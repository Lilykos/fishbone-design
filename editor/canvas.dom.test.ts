// The real canvas mounted in happy-dom over a fake API: toolbar, menu, side panel, popover, send flow, tweaks.
// The artboard pages themselves (the iframes) do not run here; messages from them are posted by hand.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { cancelled, createApi } from './api.ts'
import { saveZip } from './files.ts'
import { newDesignTarget, openSendSheet } from './send-sheet.ts'
import { workspaceLabel } from '../shared/workspace-label.ts'
import { paintSkeleton } from './skeleton.ts'
import type { Comment } from '../shared/design.ts'
import { fromPage, installDom, intersectAll, makeFake, makeComment, mountFake, press, THEME, TWEAKS, type FakeState, type Mounted, type as typeInto, unmount } from './test-dom.ts'
import { PREVIEW_CSP } from './runtime.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const mount = async (overrides: Partial<FakeState> = {}) => (m = await mountFake(Window, overrides))
const click = (node: Element) => (node as HTMLElement).click()
const zoom = (c: Mounted) => c.$('.dc-zoom')!.textContent
const picked = { dcId: 'title', path: 'body > h1:nth-of-type(1)', tag: 'h1', text: 'Welcome', html: '<h1>Welcome</h1>', rect: { x: 20, y: 30, width: 200, height: 40 } }
const viewport = { x: 20, y: 30, width: 200, height: 40 }
const popoverNode = (c: Mounted) => c.$('[data-testid="design-canvas-popover"]')

/** Switches to Comment and has the page report a picked element, as canvas.ts receives it from the runtime. */
function pick(c: Mounted, crumbs = ['body', 'main', 'h1']) {
  press(c, c.root, 'c')
  fromPage(c, 'home', { type: 'pick', picked, viewport, crumbs })
  return popoverNode(c)!
}

test('the canvas mounts with its toolbar, the design title and both artboard labels', async () => {
  const c = await mount()
  assert.ok(c.$('.dc-toolbar'))
  assert.equal(c.$('.dc-picker')!.textContent!.trim(), 'Landing page')
  const labels = c.$$('.dc-board-name').map((node) => node.textContent)
  assert.deepEqual(labels, ['Home', 'Pricing'])
  assert.deepEqual(c.slugs, ['landing'])
})

test('the bare + - 0 1 keys zoom and fit, from the canvas or an artboard, but not while a field has focus', async () => {
  const c = await mount()
  await c.settle(100)
  const fitZoom = zoom(c)
  press(c, c.root, '+')
  assert.ok(parseInt(zoom(c)!) > parseInt(fitZoom!), `+ zooms in: ${fitZoom} → ${zoom(c)}`)
  press(c, c.root, '-')
  press(c, c.root, '-')
  assert.ok(parseInt(zoom(c)!) < parseInt(fitZoom!), `- zooms out: ${zoom(c)}`)
  press(c, c.root, '1')
  assert.equal(zoom(c), '100%')
  press(c, c.root, '0')
  await c.settle(400)
  assert.equal(zoom(c), fitZoom, '0 fits the design again')
  // A key from an artboard reaches the same handler (the runtime forwards the zoom keys).
  fromPage(c, 'home', { type: 'key', key: '1', meta: false, shift: false })
  assert.equal(zoom(c), '100%')
  press(c, c.root, '0')
  await c.settle(400)
  // A digit typed into a field is typing, not a zoom.
  const field = c.dom.document.createElement('input')
  c.root.append(field)
  press(c, field, '1')
  assert.equal(zoom(c), fitZoom, 'the field got the 1')
  field.remove()
  // The tooltip names the keys that work.
  // The zoom readout opens the zoom menu, which names the same keys.
  click(c.$('.dc-zoom')!)
  assert.deepEqual(c.$$('.dc-popup .dc-menu-pick').map((b) => b.textContent!.trim()), ['Zoom in+ or =', 'Zoom out-', 'Zoom to 100%1', 'Fit to window0'])
  press(c, c.$('.dc-popup')!, 'Escape')
})

test('the tool buttons and the V H C P keys switch the active tool', async () => {
  const c = await mount()
  assert.equal(c.root.dataset.mode, 'move')
  const active = () => c.$$('[data-tool]').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.tool)
  assert.deepEqual(active(), ['move'])
  click(c.$('[data-tool="hand"]')!)
  assert.equal(c.root.dataset.mode, 'hand')
  assert.deepEqual(active(), ['hand'])
  click(c.$('[data-tool="comment"]')!)
  assert.deepEqual(active(), ['comment'])
  for (const [key, tool] of [['p', 'preview'], ['h', 'hand'], ['c', 'comment'], ['v', 'move']] as const) {
    press(c, c.root, key)
    assert.equal(c.root.dataset.mode, tool, `key ${key}`)
    assert.deepEqual(active(), [tool])
  }
})

test('zoom in, zoom out and fit change the zoom readout, and the side panel keeps it', async () => {
  const c = await mount()
  const start = zoom(c)
  click(c.byName('Zoom in (+ or =)'))
  assert.ok(parseInt(zoom(c)!) > parseInt(start!), `${start} → ${zoom(c)}`)
  click(c.byName('Zoom out (-)'))
  click(c.byName('Zoom out (-)'))
  assert.ok(parseInt(zoom(c)!) < parseInt(start!))
  click(c.byName('Fit to window (0)'))
  await c.settle(400)
  assert.equal(zoom(c), start)
  click(c.$('.dc-zoom')!)
  click(c.$$('.dc-popup .dc-menu-pick')[2]!)
  assert.equal(zoom(c), '100%', 'Zoom to 100% in the zoom menu')
  // The side panel opens and closes without touching the zoom.
  const side = c.$('.dc-side')!
  const toggle = c.byName('Side panel')
  const wasOpen = !side.classList.contains('dc-closed')
  click(toggle)
  assert.equal(side.classList.contains('dc-closed'), wasOpen)
  assert.equal(zoom(c), '100%')
  click(toggle)
  assert.equal(side.classList.contains('dc-closed'), !wasOpen)
  assert.equal(zoom(c), '100%')
})

test('D4: the design picker heads with the workspace, lists newest first with a thumbnail, the state tag or the age', async () => {
  const designs = [
    { slug: 'landing', title: 'Landing page', kind: 'prototype' as const, artboards: 2, openComments: 1, error: null },
    { slug: 'savor', title: 'Savor', kind: 'prototype' as const, artboards: 3, openComments: 0, error: null },
    { slug: 'emails', title: 'Emails', kind: 'wireframe' as const, artboards: 5, openComments: 0, error: null },
  ]
  const c = await mount({ designs })
  const now = Date.now()
  const calm = { state: 'all', reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null }
  const row = (slug: string, title: string, minutes: number, state: unknown = calm) => ({ ws: 'w', workspaceName: 'main', project: 'tea-shop', slug, title, kind: 'prototype', artboards: 2, openComments: 0, updatedAt: now - minutes * 60_000, error: null, state }) as never
  c.fake.api.homeDesigns = async () => ({
    label: 'tea-shop · main',
    designs: [row('emails', 'Emails', 38), row('landing', 'Landing page', 1, { state: 'needs-you', reasons: { unsent: 1, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null }), row('savor', 'Savor', 29)],
  })
  click(c.$('.dc-picker')!)
  await c.settle(20)
  assert.equal(c.$('.dc-menu-head')!.textContent, 'tea-shop · main', 'the heading is the workspace, not "Designs"')
  assert.deepEqual(c.$$('.dc-menu-item[data-design]').map((r) => r.dataset.design), ['landing', 'savor', 'emails'], 'newest first')
  const rows = c.$$('.dc-menu-item[data-design]')
  assert.ok(rows.every((r) => r.querySelector('.dc-menu-thumb')), 'every row has a thumbnail box')
  assert.equal(rows[0]!.querySelector('.dc-menu-tag')!.textContent, '1 to send')
  assert.equal(rows[0]!.querySelector('.dc-menu-age'), null, 'a tagged row shows the tag, not the age')
  assert.equal(rows[1]!.querySelector('.dc-menu-age')!.textContent, '29m')
  assert.equal(rows[2]!.querySelector('.dc-menu-age')!.textContent, '38m')
  press(c, c.$('.dc-menu')!, 'Escape')
})

test('the design picker still works, by name under "Designs", where the host has no panel data', async () => {
  const c = await mount({ designs: [{ slug: 'b', title: 'Bravo', kind: 'prototype' as const, artboards: 1, openComments: 0, error: null }, { slug: 'a', title: 'Alpha', kind: 'prototype' as const, artboards: 1, openComments: 0, error: null }] })
  click(c.$('.dc-picker')!)
  assert.equal(c.$('.dc-menu-head')!.textContent, 'Designs')
  assert.deepEqual(c.$$('.dc-menu-item[data-design]').map((r) => r.dataset.design), ['a', 'b'])
  assert.equal(c.$('.dc-menu-thumb'), null)
  press(c, c.$('.dc-menu')!, 'Escape')
})

test('the design menu opens, filters its rows and closes on Escape', async () => {
  const designs = Array.from({ length: 12 }, (_, i) => ({
    slug: i === 0 ? 'landing' : `design-${i}`,
    title: i === 0 ? 'Landing page' : i === 1 ? 'Checkout flow' : `Design ${i}`,
    kind: 'prototype' as const,
    artboards: 2,
    openComments: 0,
    error: null,
  }))
  const c = await mount({ designs })
  const picker = c.$('.dc-picker')!
  assert.equal(c.$('.dc-menu'), null)
  click(picker)
  assert.ok(c.$('.dc-menu'))
  assert.equal(picker.getAttribute('aria-expanded'), 'true')
  assert.equal(c.$$('.dc-menu-item[data-design]').length, 12)
  const filter = c.$('.dc-menu-filter') as HTMLInputElement
  typeInto(c, filter, 'check')
  assert.deepEqual(c.$$('.dc-menu-item[data-design]').map((row) => row.dataset.design), ['design-1'])
  typeInto(c, filter, 'zzz')
  assert.equal(c.$$('.dc-menu-item[data-design]').length, 0)
  assert.equal(c.$('.dc-side-empty')!.textContent, 'No designs match.')
  press(c, filter, 'Escape')
  assert.equal(c.$('.dc-menu'), null)
  assert.equal(picker.getAttribute('aria-expanded'), 'false')
})

test('the comments list shows open comments, and Show resolved adds the resolved one', async () => {
  const c = await mount()
  const items = () => c.$$('.dc-item').map((item) => item.querySelector('.dc-item-body')!.textContent)
  assert.deepEqual(items(), ['Make the title bigger', 'Use the brand color'])
  assert.deepEqual(c.$$('.dc-side-section').map((s) => s.textContent), ['Not sent yet1', 'Sent to the agent1'])
  const box = c.$('.dc-check input') as HTMLInputElement
  box.checked = true
  box.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  assert.deepEqual(items(), ['Make the title bigger', 'Use the brand color', 'Fix the typo'])
  box.checked = false
  box.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  assert.equal(items().length, 2)
})

test('Resolve in a comment popover calls updateComment; Reopen then calls reopenComment, with no reply when the field is empty', async () => {
  const c = await mount()
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  assert.equal(popoverNode(c)!.querySelector('.dc-reply'), null, 'an unresolved comment has no reply field')
  assert.equal(c.root.querySelector('.dc-reopen-row'), null, 'nor a Reopen button anywhere')
  click(c.byName('Resolve'))
  await c.settle()
  assert.deepEqual(c.fake.called('updateComment')[0]!.args, ['landing', 'c-test1', { status: 'resolved' }])
  // The resolved comment leaves the open list; its popover now offers Reopen.
  assert.equal(c.$$('.dc-item').length, 1)
  click(popoverNode(c)!.querySelector<HTMLButtonElement>('.dc-reopen-row button')!)
  await c.settle()
  assert.deepEqual(c.fake.called('reopenComment')[0]!.args, ['landing', 'c-test1', undefined])
  assert.equal(c.$$('.dc-item').length, 2)
})

/** Turns on the list's Show resolved switch. */
function showResolved(c: Mounted): void {
  const box = c.$('.dc-check input') as HTMLInputElement
  box.checked = true
  box.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
}

test('T07: a resolved comment’s popover and card have a labelled reply field and Reopen; Reopen sends the reply, and Enter does the same', async () => {
  const c = await mount({ comments: [makeComment(1, 'pending', 'Make the title bigger'), { ...makeComment(2, 'resolved', 'Fix the typo'), resolution: 'Fixed it', resolvedAt: Date.now() }, { ...makeComment(3, 'resolved', 'Tighten spacing'), resolution: 'Done' }] })
  showResolved(c)
  const cards = c.$$('.dc-item .dc-reopen-row')
  assert.equal(cards.length, 2, 'a card for each resolved comment, and none for the pending one')
  const field = cards[0]!.querySelector('input')!
  assert.equal(field.getAttribute('aria-label'), 'Reply to the agent…')
  assert.equal(field.placeholder, 'Reply to the agent…')
  // From the card, by the button, with a reply
  typeInto(c, field, '  Still has a typo  ')
  click(cards[0]!.querySelector('button')!)
  await c.settle()
  assert.deepEqual(c.fake.called('reopenComment')[0]!.args, ['landing', 'c-test2', 'Still has a typo'])
  assert.equal(c.fake.state.comments.find((x) => x.id === 'c-test2')!.status, 'pending')
  // From the popover, by Enter in the field
  fromPage(c, 'home', { type: 'pin', id: 'c-test3', viewport })
  const popoverField = popoverNode(c)!.querySelector<HTMLInputElement>('.dc-reply')!
  assert.equal(popoverField.getAttribute('aria-label'), 'Reply to the agent…')
  typeInto(c, popoverField, 'Not quite')
  press(c, popoverField, 'Enter')
  await c.settle()
  assert.deepEqual(c.fake.called('reopenComment')[1]!.args, ['landing', 'c-test3', 'Not quite'])
  // An empty field with Enter reopens in one go too
  assert.equal(c.fake.state.comments.find((x) => x.id === 'c-test3')!.status, 'pending')
})

test('T07: Escape in a resolved comment’s reply field closes the popover without reopening, and keeps what was typed', async () => {
  const c = await mount({ comments: [{ ...makeComment(1, 'resolved', 'Fix the typo'), resolution: 'Fixed it', resolvedAt: Date.now() }] })
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  const field = popoverNode(c)!.querySelector<HTMLInputElement>('.dc-reply')!
  typeInto(c, field, 'Half a reply')
  press(c, field, 'Escape')
  await c.settle()
  assert.equal(popoverNode(c), null, 'the popover closed')
  assert.equal(c.fake.called('reopenComment').length, 0, 'and nothing was reopened')
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  assert.equal(popoverNode(c)!.querySelector<HTMLInputElement>('.dc-reply')!.value, 'Half a reply')
})

test('T07: a reopened comment shows the earlier exchange above the agent’s new note, in the popover and on its card, oldest first', async () => {
  const resolvedAgain: Comment = { ...makeComment(1, 'resolved', 'Bigger'), resolution: 'Second try', resolvedAt: Date.now(), thread: [{ by: 'agent', text: 'First try', at: 1 }, { by: 'you', text: 'Closer', at: 2 }] }
  const c = await mount({ comments: [resolvedAgain] })
  showResolved(c)
  const card = c.$('.dc-item')!
  assert.deepEqual([...card.querySelectorAll('.dc-exchange-line')].map((n) => n.textContent), ['The agent: First try', 'You: Closer'])
  assert.ok(card.querySelector('.dc-exchange')!.compareDocumentPosition(card.querySelector('.dc-resolved-text')!) & 4, 'the exchange comes before the new note')
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  const lines = [...popoverNode(c)!.querySelectorAll('.dc-popover-body, .dc-exchange-line, .dc-resolution:not(.dc-exchange)')].map((n) => n.textContent)
  assert.deepEqual(lines, ['Bigger', 'The agent: First try', 'You: Closer', '✓ The agent: Second try'])
})

test('a failed resolve shows its error in a toast and keeps the comment open', async () => {
  const c = await mount()
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  c.fake.failNext('updateComment', new Error('disk full'))
  click(c.byName('Resolve'))
  // The toast gets its text 50 ms after it opens (so screen readers announce it); wait for that, not a fixed time, so a busy machine cannot beat it.
  for (let i = 0; i < 50 && !/disk full/.test(c.$('.dc-toast-error')?.textContent ?? ''); i++) await c.settle(20)
  assert.match(c.$('.dc-toast-error')!.textContent!, /disk full/)
  assert.equal(c.$$('.dc-item').length, 2)
})

test('the new-comment popover keeps the draft while stepping to the parent and back', async () => {
  const c = await mount()
  const posts: Array<{ type: string; dir?: string }> = []
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: { type: string }) => void }).postMessage = (message) => void posts.push(message)
  const popover = pick(c, ['main', 'h1'])
  // Friendly names, not tags or data-dc-id values: the picked heading is named by its text.
  // One label leads, as in the mockup: the artboard, then the element; the arrows sit at its end in the same row.
  const where = popover.querySelector('.dc-popover-where') as HTMLElement
  assert.match(where.textContent!, /^.+ › Welcome$/)
  assert.equal(where.title, `${where.textContent!.split(' › ')[0]} › Main › Welcome`, 'the tooltip has the whole path')
  assert.deepEqual([...where.parentElement!.children].map((node) => node.tagName + (node.className.includes('dc-mini') ? '.mini' : '')).slice(-3), ['SPAN', 'BUTTON.mini', 'BUTTON.mini'], 'label, then ↑ and ↓, in one row')
  assert.equal(popover.querySelector('.dc-crumbs'), null, 'no second line for the path')
  assert.ok(!/data-dc-id|main ›|\bh1\b/.test(popover.textContent!), popover.textContent!)
  typeInto(c, popover.querySelector('textarea')!, 'Make this bolder')
  // ↑ asks the page for the parent; the page answers with a new pick.
  click(c.byName('Select the parent element (Alt+↑)'))
  assert.deepEqual(posts.filter((p) => p.type === 'pick-step').map((p) => p.dir), ['parent'])
  fromPage(c, 'home', { type: 'pick', picked: { ...picked, tag: 'main', text: '', dcId: undefined }, viewport, crumbs: ['main'] })
  const again = popoverNode(c)!
  assert.match(again.querySelector('.dc-popover-where')!.textContent!, /^.+ › .+$/)
  assert.ok(!/Welcome/.test(again.querySelector('.dc-popover-where')!.textContent!), 'the parent is named now')
  assert.equal((again.querySelector('textarea') as HTMLTextAreaElement).value, 'Make this bolder')
  // ↓, and Alt+↓ while typing, step back to the child.
  click(c.byName('Back to the child element (Alt+↓)'))
  press(c, again.querySelector('textarea')!, 'ArrowDown', { altKey: true })
  assert.deepEqual(posts.filter((p) => p.type === 'pick-step').map((p) => p.dir), ['parent', 'child', 'child'])
  fromPage(c, 'home', { type: 'pick', picked, viewport, crumbs: ['main', 'h1'] })
  assert.equal((popoverNode(c)!.querySelector('textarea') as HTMLTextAreaElement).value, 'Make this bolder')
})

const region = { x: 320, y: 100, width: 320, height: 180 }

test('T05: a pick with a region opens the popover for an area: the crumb says so, the parent and child steps are gone, and Add comment saves the region', async () => {
  const c = await mount()
  const posts: Array<{ type: string; pins?: Array<{ id: string; region?: unknown }>; selectedId?: string | null }> = []
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: { type: string }) => void }).postMessage = (message) => void posts.push(message)
  press(c, c.root, 'c')
  fromPage(c, 'home', { type: 'pick', picked: { ...picked, region }, viewport: region, crumbs: ['body', 'main', 'h1'] })
  const popover = popoverNode(c)!
  assert.match(popover.querySelector('.dc-popover-where')!.textContent!, /^.+ › Area, 320 × 180$/)
  assert.equal(popover.querySelectorAll('.dc-mini').length, 0, 'no parent or child step for a box')
  assert.equal(c.root.querySelector('[aria-label="Select the parent element (Alt+↑)"]'), null)
  // Alt+↑ while typing does not ask the page for a parent either.
  const area = popover.querySelector('textarea')!
  press(c, area, 'ArrowUp', { altKey: true })
  assert.equal(posts.filter((p) => p.type === 'pick-step').length, 0)
  typeInto(c, area, 'This corner is too busy')
  click(c.byName('Add comment'))
  await c.settle()
  const anchor = c.fake.called('addComment')[0]!.args[2] as { tag: string; region?: unknown }
  assert.deepEqual(anchor.region, region, 'the area is saved with the comment')
  assert.equal(anchor.tag, 'h1', 'the other anchor fields are the element under the centre')
  // The pin is placed from the region, and the page is told which comment is selected when it is opened again.
  const saved = c.fake.state.comments.at(-1)!
  fromPage(c, 'home', { type: 'ready', height: 900 })
  fromPage(c, 'home', { type: 'pin', id: saved.id, viewport: region })
  const last = posts.filter((p) => p.type === 'pins').at(-1)!
  assert.deepEqual(last.pins!.find((pin) => pin.id === saved.id)!.region, region, 'the pin message carries the region, for the pin and the outline')
  assert.equal(last.selectedId, saved.id)
  assert.match(popoverNode(c)!.querySelector('.dc-popover-sub')!.textContent!, /Area, 320 × 180/, 'the open comment names the area too')
  assert.ok(c.$$('.dc-item-where').some((node) => /^Area, 320 × 180 · /.test(node.textContent!)), 'and so does its card in the list')
})

test('T05: a pick without a region still has the steps, and a picked element comment has no region', async () => {
  const c = await mount()
  const popover = pick(c)
  assert.equal(popover.querySelectorAll('.dc-mini').length, 2)
  typeInto(c, popover.querySelector('textarea')!, 'Larger')
  click(c.byName('Add comment'))
  await c.settle()
  assert.equal('region' in (c.fake.called('addComment')[0]!.args[2] as object), false)
})

test('adding a comment from the popover calls addComment with the draft and closes it', async () => {
  const c = await mount()
  const popover = pick(c)
  typeInto(c, popover.querySelector('textarea')!, '  Larger please  ')
  click(c.byName('Add comment'))
  await c.settle()
  const [slug, body, anchor] = c.fake.called('addComment')[0]!.args as [string, string, { artboardId: string; tag: string }]
  assert.equal(slug, 'landing')
  assert.equal(body, 'Larger please')
  assert.equal(anchor.artboardId, 'home')
  assert.equal(anchor.tag, 'h1')
  assert.equal(popoverNode(c), null)
  assert.equal(c.$$('.dc-item').length, 3)
})

test('Escape in the popover closes an empty draft at once, but a typed draft needs a second press', async () => {
  const c = await mount()
  let popover = pick(c)
  press(c, popover.querySelector('textarea')!, 'Escape')
  assert.equal(popoverNode(c), null)

  popover = pick(c)
  const area = popover.querySelector('textarea')!
  typeInto(c, area, 'half a thought')
  press(c, area, 'Escape')
  assert.ok(popoverNode(c), 'the first Escape keeps the draft')
  assert.equal(popover.querySelector('.dc-hint')!.textContent, 'Press Esc again to discard')
  press(c, area, 'Escape')
  assert.equal(popoverNode(c), null)
  assert.equal(c.fake.called('addComment').length, 0)
})

test('leaving Comment mode keeps a popover that holds a draft; Cancel and Close dismiss popovers', async () => {
  const c = await mount()
  const popover = pick(c)
  typeInto(c, popover.querySelector('textarea')!, 'do not lose me')
  press(c, c.root, 'v')
  assert.equal(c.root.dataset.mode, 'move')
  assert.ok(popoverNode(c), 'the draft survives the tool change')
  click(c.byName('Cancel'))
  assert.equal(popoverNode(c), null)
  fromPage(c, 'home', { type: 'pin', id: 'c-test2', viewport })
  assert.ok(popoverNode(c))
  click(c.byName('Close'))
  assert.equal(popoverNode(c), null)
})

/** Routes the canvas's sends through the real send sheet, as main.ts does, with one agent running. */
function withSheet(c: Mounted, onSend: () => Promise<void> = async () => {}) {
  const sheetTexts: string[] = []
  c.fake.api.sendToAgent = async ({ text, kind, summary }, onConfirm) => {
    sheetTexts.push(text)
    const sent = await openSendSheet({
      host: c.root,
      text,
      kind,
      ...(onConfirm ? { onConfirm } : {}),
      ...(summary ? { summary } : {}),
      rows: [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' }],
      preferred: null,
      onSend,
      onLaunch: async () => {},
    })
    if (!sent) throw cancelled()
  }
  return sheetTexts
}
const sendButton = (c: Mounted) => c.$('[data-testid="design-canvas-send"]') as HTMLButtonElement
const sheetButton = (c: Mounted, label: string) => c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === label) as HTMLButtonElement

test("with Orca's native picker and no agent chosen, Send says it will ask; picking an agent names it again", async () => {
  const c = await mount({ nativePicker: true, comments: [makeComment(1, 'pending', 'Make the title bigger'), makeComment(2, 'pending', 'Check the spacing')] })
  await c.settle(20)
  assert.equal(sendButton(c).textContent!.trim(), 'Send 2 comments…')
  click(c.$('[data-testid="design-canvas-send-menu"]') as HTMLButtonElement)
  await c.settle(20)
  click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.includes('#t2'))!)
  await c.settle(20)
  assert.equal(sendButton(c).textContent!.trim(), 'Send 2 to Claude')
})

test('Send opens the sheet with the request text, and Cancel closes it without marking anything sent', async () => {
  const c = await mount()
  const texts = withSheet(c)
  assert.equal(sendButton(c).textContent!.trim(), 'Send 1 to Claude')
  click(sendButton(c))
  await c.settle()
  assert.ok(c.$('.dc-sheet'))
  // The sheet is only a preview: the footer button keeps its label until the person confirms.
  assert.equal(sendButton(c).textContent!.trim(), 'Send 1 to Claude')
  assert.equal(c.$('.dc-sheet details pre')!.textContent, texts[0])
  assert.match(texts[0]!, /Make the title bigger/)
  click(sheetButton(c, 'Cancel'))
  await c.settle()
  assert.equal(c.$('.dc-sheet'), null)
  assert.equal(c.fake.called('markSent').length, 0)
  assert.equal(c.$('.dc-toast-error'), null, 'closing the sheet is not an error')
  assert.equal(sendButton(c).disabled, false)
})

test('D11: Escape on the send sheet puts focus back on the Send button that opened it', async () => {
  const c = await mount()
  withSheet(c)
  sendButton(c).focus()
  click(sendButton(c))
  await c.settle()
  assert.ok(c.$('.dc-sheet'))
  c.$('.dc-sheet')!.dispatchEvent(new c.dom.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as unknown as Event)
  await c.settle()
  assert.equal(c.$('.dc-sheet'), null)
  assert.equal(c.dom.document.activeElement, sendButton(c), 'focus is on the Send button, not the page')
})

test('while a send is in flight both Send buttons are disabled, and a finished send marks the comments sent', async () => {
  const c = await mount()
  let finish!: () => void
  withSheet(c, () => new Promise<void>((resolve) => (finish = resolve)))
  click(sendButton(c))
  await c.settle()
  click(sheetButton(c, 'Send'))
  await c.settle()
  assert.equal(sheetButton(c, 'Cancel').disabled, true)
  assert.equal(sendButton(c).disabled, true)
  assert.equal(sendButton(c).textContent!.trim(), 'Sending…')
  finish()
  await c.settle(20)
  assert.equal(c.$('.dc-sheet'), null)
  assert.deepEqual(c.fake.called('markSent')[0]!.args, ['landing', ['c-test1']])
  assert.deepEqual(c.$$('.dc-side-section').map((s) => s.textContent), ['Sent to the agent2'])
})

test('the Tweaks tab lists a control per tweak, and a change saves through saveTweaks', async () => {
  const c = await mount()
  click(c.byName('Tweaks'))
  const rows = c.$$('.dc-tweak')
  assert.deepEqual(rows.map((row) => row.querySelector('.dc-tweak-name')!.textContent), ['Accent color', 'Corner radius', 'Show badge'])
  assert.ok(rows[0]!.querySelector('input[type="color"]'))
  assert.ok(rows[1]!.querySelector('input[type="range"]'))
  const toggle = rows[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  assert.equal(toggle.checked, true)
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  assert.equal(c.fake.called('saveTweaks').length, 0, 'the save waits a moment for more changes')
  await c.settle(450)
  assert.deepEqual(c.fake.called('saveTweaks')[0]!.args, ['landing', { badge: false }])
})

test('a design whose manifest is broken shows its error in place of the artboards', async () => {
  const c = await mount({ error: 'landing/design.json is not valid JSON: Expected property name or \'}\' in JSON at position 54 (line 3 column 5)' })
  assert.equal(c.$$('.dc-board').length, 0)
  const state = c.$('[data-testid="design-canvas-unreadable"]')!
  assert.equal(state.querySelector('h2')!.textContent, "This design can't be read")
  assert.equal(state.querySelector('p')!.textContent, 'design.json has a syntax error near line 3.')
  assert.deepEqual([...state.querySelectorAll('button')].map((b) => b.textContent!.trim()), ['Open design.json', 'Ask the agent to fix it'])
  // Nothing is loaded: the tools, zoom and the comment hint wait.
  assert.ok(c.$$('.dc-dock [data-tool]').every((b) => (b as HTMLButtonElement).disabled))
  assert.equal((c.$('.dc-zoom') as HTMLButtonElement).disabled, true)
  assert.ok(!c.$('.dc-side-list:not(.dc-tweaks) .dc-side-empty'), 'no comment hint without a design')
  click(c.byName('Open design.json'))
  await c.settle()
  assert.deepEqual(c.fake.called('openManifest')[0]!.args, ['landing'])
  click(c.byName('Ask the agent to fix it'))
  await c.settle()
  const sent = c.fake.called('sendToAgent')[0]!.args
  assert.match(String(sent[0]), /syntax error near line 3/)
  assert.equal(sent[1], 'fix')
  // Fixing the file brings the canvas back by itself.
  c.fake.state.error = null
  c.fake.state.version++
  c.handle.refresh(['landing'], true)
  await c.settle(20)
  assert.ok(!c.$('[data-testid="design-canvas-unreadable"]'))
  assert.equal(c.$$('.dc-board').length, 2)
  assert.ok(c.$$('.dc-dock [data-tool]').every((b) => !(b as HTMLButtonElement).disabled))
})

test('a schema problem is worded for people', async () => {
  const c = await mount({ error: 'landing/design.json: title: Too big: expected string to have <=200 characters' })
  assert.equal(c.$('[data-testid="design-canvas-unreadable"] p')!.textContent, 'title: must be at most 200 characters')
})

test('Add comment stays disabled until the draft has text', async () => {
  const c = await mount()
  const box = pick(c)
  const add = [...box.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Add comment') as HTMLButtonElement
  assert.equal(add.disabled, true)
  const area = box.querySelector('textarea') as HTMLTextAreaElement
  typeInto(c, area, '   ')
  assert.equal(add.disabled, true, 'whitespace is not a comment')
  typeInto(c, area, 'Bigger please')
  assert.equal(add.disabled, false)
})

test('clicking a comment whose element is in view does not move the camera', async () => {
  const c = await mount()
  const before = c.$('.dc-world')!.style.transform
  click(c.$$('.dc-item')[0]!)
  await c.settle(400)
  assert.equal(c.$('.dc-world')!.style.transform, before)
  assert.ok(popoverNode(c), 'the comment still opens')
})

test('the New design modal says where it will send', async () => {
  const c = await mount()
  c.handle.startNew()
  await c.settle(20)
  assert.equal(c.$('[data-testid="design-canvas-target"]')!.textContent, 'New Claude in Playground')
})

test('the New design dialog is modal: the canvas behind it inert, Tab kept inside, Escape from any control closes it and focus goes back (review U3)', async () => {
  const c = await mount()
  const trigger = c.byName('More')
  trigger.focus()
  c.handle.startNew()
  await c.settle(20)
  const dialog = c.$('[data-testid="design-canvas-new"]') as HTMLElement
  assert.ok(trigger.closest('[inert]'), 'the toolbar behind the dialog is inert')
  assert.equal(dialog.closest('[inert]'), null)
  const doc = dialog.ownerDocument
  const stops = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), textarea')]
  const tab = (shiftKey: boolean) => {
    const event = new (doc.defaultView as any).KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
    ;(doc.activeElement as HTMLElement).dispatchEvent(event)
    return event
  }
  stops.at(-1)!.focus()
  assert.equal(tab(false).defaultPrevented, true)
  assert.equal(doc.activeElement, stops[0], 'Tab from the last control goes to the first')
  assert.equal(tab(true).defaultPrevented, true)
  assert.equal(doc.activeElement, stops.at(-1), 'and Shift+Tab back')
  stops[0]!.dispatchEvent(new (doc.defaultView as any).KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await c.settle(150)
  assert.equal(c.$('[data-testid="design-canvas-new"]'), null, 'Escape on a kind button closes it too')
  assert.equal(trigger.closest('[inert]'), null)
  assert.equal(doc.activeElement, trigger)
})

// ---- RR2-3: nothing typed in the New design dialog reaches the design behind it ----

const MODAL_KEYS: Array<[string, Record<string, unknown>]> = [
  ['z', { metaKey: true }], ['z', { ctrlKey: true }], ['Z', { metaKey: true, shiftKey: true }], ['y', { ctrlKey: true }],
  ['Delete', {}], ['Backspace', {}],
  ['ArrowLeft', {}], ['ArrowRight', {}], ['ArrowUp', {}], ['ArrowDown', {}], ['ArrowRight', { shiftKey: true }],
  ['v', {}], ['h', {}], ['c', {}], ['p', {}],
  ['+', {}], ['=', {}], ['-', {}], ['0', {}], ['1', {}], ['G', { shiftKey: true }], [' ', {}],
]

test('RR2-3: keys pressed in the New design dialog never reach the canvas behind it, and Undo changes nothing', async () => {
  const c = await mount()
  await c.settle(100)
  fromPage(c, 'home', { type: 'text-edited', target: { dcId: 'title', path: [], index: 0 }, before: 'Welcome', after: 'Hello' })
  await c.settle(20)
  assert.equal(c.fake.called('editText').length, 1, 'the edit was written')
  c.handle.startNew()
  await c.settle(20)
  const dialog = c.$('[data-testid="design-canvas-new"]') as HTMLElement
  assert.ok(dialog)
  const reached: string[] = []
  c.root.addEventListener('keydown', (event) => reached.push(event.key))
  const fit = zoom(c)
  const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled)')]
  assert.ok(buttons.length > 1)
  for (const control of [buttons[0]!, buttons.at(-1)!]) {
    control.focus()
    for (const [key, init] of MODAL_KEYS) {
      press(c, control, key, init)
      await c.settle(5)
      assert.equal(c.fake.called('editText').length, 1, `${JSON.stringify([key, init])} did not undo or redo the design behind`)
      assert.equal(c.root.dataset.mode, 'move', `${key} did not switch the tool`)
      assert.equal(zoom(c), fit, `${key} did not zoom`)
    }
  }
  assert.deepEqual(reached, [], 'no key got past the dialog')
  assert.ok(c.$('[data-testid="design-canvas-new"]'), 'the dialog is still open')
  // An artboard's forwarded key is the same handler: it cannot zoom or undo while the dialog is open.
  fromPage(c, 'home', { type: 'key', key: '1', meta: false, shift: false })
  fromPage(c, 'home', { type: 'key', key: 'z', meta: true, shift: false })
  await c.settle(20)
  assert.equal(zoom(c), fit)
  assert.equal(c.fake.called('editText').length, 1)
  // Closed, Undo works again.
  press(c, buttons[0]!, 'Escape')
  await c.settle(150)
  press(c, c.root, 'z', { metaKey: true })
  await c.settle(20)
  assert.equal(c.fake.called('editText').length, 2, 'Undo is back once the dialog is closed')
})

test('RR2-3: Escape closes the dialog and goes no further, so it does not also leave the tool behind it', async () => {
  const c = await mount()
  press(c, c.root, 'c')
  assert.equal(c.root.dataset.mode, 'comment')
  c.handle.startNew()
  await c.settle(20)
  const button = c.$('[data-testid="design-canvas-new"] button:not(:disabled)') as HTMLElement
  button.focus()
  press(c, button, 'Escape')
  await c.settle(150)
  assert.equal(c.$('[data-testid="design-canvas-new"]'), null)
  assert.equal(c.root.dataset.mode, 'comment', 'the same Escape did not also leave Comment mode')
})

test('the New design card begins on the kind the "Start new designs as" setting names', async () => {
  const c = (m = await mountFake(Window, {}, { startKind: 'wireframe' }))
  c.handle.startNew()
  await c.settle(20)
  assert.deepEqual(c.$$('.dc-seg button').filter((b) => b.classList.contains('on')).map((b) => b.textContent), ['Wireframe'])
})

test('the New design card begins on high fidelity when no kind is set', async () => {
  const c = await mount()
  c.handle.startNew()
  await c.settle(20)
  assert.deepEqual(c.$$('.dc-seg button').filter((b) => b.classList.contains('on')).map((b) => b.textContent), ['High fidelity'])
})

test('the New design modal shows the workspace name as the panel does, once (R13)', async () => {
  const c = await mount()
  c.fake.api.sendTarget = async () => newDesignTarget([], workspaceLabel('orca', 'Design Playground'))
  c.handle.startNew()
  await c.settle(20)
  assert.equal(c.$('[data-testid="design-canvas-target"]')!.textContent, 'New Claude in design · orca · Design Playground')
})

test('a workspace whose project has the same name shows that name once (R13)', async () => {
  const c = await mount()
  c.fake.api.sendTarget = async () => newDesignTarget([], workspaceLabel('orca', 'orca'))
  c.handle.startNew()
  await c.settle(20)
  assert.equal(c.$('[data-testid="design-canvas-target"]')!.textContent, 'New Claude in design · orca')
})

test('S4: a page over the rendering budget shows on its board what happened and what to do', async () => {
  const c = await mount()
  const cases: Array<[string, string]> = [
    ['[page_assets_too_big] the files pricing.html uses add up to over 24 MB', "Couldn't show this page: the images, fonts and styles it uses add up to over 24 MB. Ask the agent to use smaller files, or fewer copies of them."],
    ['[page_source_too_big] pricing.html is over 8 MB of HTML', "Couldn't show this page: its HTML is over 8 MB. Ask the agent to make it smaller, or split it into more artboards."],
    ['[page_too_many_files] pricing.html refers to files more than 2000 times', "Couldn't show this page: it uses files more than 2000 times. Ask the agent to use fewer images and stylesheet imports."],
  ]
  for (const [error, shown] of cases) {
    c.fake.state.artboards = [c.fake.state.artboards[0]!, { ...c.fake.state.artboards[1]!, html: null, error, version: `v-${error.length}` }]
    c.fake.state.version++
    c.handle.refresh(['landing'], true)
    await c.settle(20)
    assert.equal(c.$('[data-board="pricing"] .dc-board-error')!.textContent, shown)
  }
})

test('an artboard whose page cannot be read shows the reason on the board', async () => {
  const c = await mount()
  const broken = { ...c.fake.state.artboards[1]!, html: null, error: 'pricing.html is missing', version: 'v-broken' }
  c.fake.state.artboards = [c.fake.state.artboards[0]!, broken]
  c.fake.state.version++
  c.handle.refresh(['landing'], true)
  await c.settle(20)
  assert.equal(c.$('[data-board="pricing"] .dc-board-error')!.textContent, 'pricing.html is missing')
  assert.equal(c.$('[data-board="pricing"] iframe'), null)
  assert.ok(c.$('[data-board="home"] iframe'), 'the other board is unaffected')
})

test('a page error keeps its size on screen: its words sit in their own box, the world carries the zoom, and a board too small on screen drops the words', async () => {
  const c = await mount()
  const broken = { ...c.fake.state.artboards[1]!, html: null, error: 'pricing.html is missing', version: 'v-broken' }
  c.fake.state.artboards = [c.fake.state.artboards[0]!, broken]
  c.fake.state.version++
  c.handle.refresh(['landing'], true)
  await c.settle(20)
  const error = c.$('[data-board="pricing"] .dc-board-error')!
  assert.equal(error.querySelector('.dc-board-error-text')!.textContent, 'pricing.html is missing', 'the words are in the box the stylesheet scales back')
  const world = c.$('.dc-world')!
  const shown = () => Number(world.style.getPropertyValue('--dc-zoom'))
  const scaled = () => Number(/scale\(([\d.e-]+)\)/.exec(world.style.transform)![1])
  assert.ok(shown() > 0)
  assert.equal(shown(), scaled(), 'the stylesheet reads the same zoom the world is drawn at')
  // At 100% the board has room for the words; zoomed far out it has not, and its label's mark stands for them.
  press(c, c.root, '1')
  await c.settle(400)
  assert.equal(shown(), 1)
  assert.equal(error.classList.contains('dc-tiny'), false, 'room for the words at 100%')
  const out = () => {
    const event = new c.dom.win.WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }) as unknown as Event
    Object.assign(event, { ctrlKey: true, clientX: 50, clientY: 50 })
    c.$('.dc-viewport')!.dispatchEvent(event)
  }
  for (let i = 0; i < 60 && broken.width * shown() >= 120; i++) out()
  await c.settle(20)
  assert.ok(broken.width * shown() < 120, `zoomed out far enough: ${shown()}`)
  assert.equal(shown(), scaled())
  assert.equal(error.classList.contains('dc-tiny'), true, 'no room for the words: they are dropped')
})

// ---- QA batch D: first paint and polish ----

const sideClosed = (c: Mounted) => c.$('.dc-side')!.classList.contains('dc-closed')

test('the side panel starts closed for a design with no comments and no tweaks', async () => {
  const c = await mount({ comments: [], tweaks: [] })
  assert.equal(sideClosed(c), true)
  assert.equal(c.$('.dc-badge')!.textContent, '')
})

test('the side panel opens on Tweaks when only tweaks exist, and the toolbar badge counts them', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  assert.equal(sideClosed(c), false)
  assert.equal(c.$('.dc-tab.dc-on')!.textContent!.startsWith('Tweaks'), true)
  assert.equal(c.$('.dc-badge')!.textContent, String(TWEAKS.length))
})

test('a manual close is remembered for the workspace, and wins over the default', async () => {
  const seen: boolean[] = []
  const c = await mount({ comments: [makeComment(1, 'pending', 'Make it bigger')], tweaks: [] })
  assert.equal(sideClosed(c), false)
  unmount(m)
  m = await mountFake(Window, { comments: [makeComment(1, 'pending', 'Make it bigger')] }, { initialSide: false, onSideChange: (open) => void seen.push(open) })
  assert.equal(sideClosed(m), true)
  click(m.byName('Side panel'))
  assert.deepEqual(seen, [true])
})

test('a toast is an opaque family surface with the normal foreground, not the inverted pill and not a coloured strip', async () => {
  const c = await mount()
  const css = [...c.root.querySelectorAll('style')].map((node) => node.textContent).join('')
  const rule = /\.dc-toast \{[^}]*\}/.exec(css)![0]
  assert.match(rule, /background: var\(--dc-opaque\)/)
  assert.match(rule, /color: var\(--dc-fg\)/)
  assert.match(rule, /box-shadow: var\(--dc-floating\)/)
  assert.match(rule, /border-radius: 8px/)
  assert.ok(!/\.dc-toast[^{]*\{[^}]*border-left/.test(css), 'no 3px strip on any toast: the icon and the ink carry the state')
})

test('the first paint names the last design and shows a loading line, before the canvas mounts', async () => {
  const dom = installDom(Window)
  try {
    const skeleton = paintSkeleton(dom.host, THEME, 'Opening canvas…')
    skeleton.setName('Landing page')
    const node = dom.host.querySelector('[data-testid="design-canvas-skeleton"]')!
    assert.match(node.textContent!, /Landing page/)
    assert.match(node.textContent!, /Opening canvas…/)
    skeleton.remove()
    assert.equal(dom.host.querySelector('[data-testid="design-canvas-skeleton"]'), null)
  } finally {
    dom.close()
  }
})

const phones = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `p${i}`, title: `Onboarding step ${i + 1}`, file: `p${i}.html`, width: 390, height: 600, html: '<p>x</p>', error: null,
  version: `v${i}`, source: `s${i}`, group: i < n - 2 ? 'Phones' : 'Desktops',
}))

test('narrow boards keep a readable label, and the group is a heading above its row, not in the label', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  for (const node of c.$$('.dc-board-name')) {
    // Either enough of the title, or only the board's number when there is no room for it.
    assert.ok(node.textContent!.startsWith('Onboard') || /^\d+$/.test(node.textContent!), `"${node.textContent}"`)
  }
  assert.deepEqual(c.$$('.dc-group-head').map((node) => node.textContent), ['Phones · 8', 'Desktops · 2'])
  // The tooltip still names the group.
  assert.ok(c.$('.dc-board-label')!.title.includes('Phones'))
})

test('double-clicking a board label, or Enter on it, glides to that board at 100%', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const start = parseInt(zoom(c)!)
  assert.ok(start < 50, `fit zoom ${start}`)
  const label = c.$$('.dc-board-label')[3]!
  label.dispatchEvent(new c.dom.win.MouseEvent('dblclick', { bubbles: true }) as unknown as Event)
  await c.settle(500)
  assert.equal(zoom(c), '100%')
  click(c.byName('Fit to window (0)'))
  await c.settle(400)
  assert.equal(parseInt(zoom(c)!), start)
  press(c, c.$$('.dc-board-name')[5]!, 'Enter')
  await c.settle(500)
  assert.equal(zoom(c), '100%')
})

test('entering Preview from a small fit zoom glides to the first board', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  assert.ok(parseInt(zoom(c)!) < 50)
  press(c, c.root, 'p')
  await c.settle(500)
  assert.equal(c.root.dataset.mode, 'preview')
  assert.equal(zoom(c), '100%')
})

test('with nothing loaded the tool shortcuts do nothing, and the mode goes back to Move', async () => {
  const c = await mount()
  press(c, c.root, 'c')
  assert.equal(c.root.dataset.mode, 'comment')
  c.fake.state.error = 'landing/design.json is missing'
  c.fake.state.version++
  c.handle.refresh(['landing'], true)
  await c.settle(20)
  assert.equal(c.root.dataset.mode, 'move')
  press(c, c.root, 'c')
  assert.equal(c.root.dataset.mode, 'move')
  assert.equal(c.$('[data-testid="design-canvas-unreadable"] p')!.textContent, 'design.json is missing.')
})

test('a first comment opens the side panel on Comments, even when the design has tweaks', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  assert.equal(c.$('.dc-tab.dc-on')!.textContent!.startsWith('Tweaks'), true)
  typeInto(c, pick(c).querySelector('textarea')!, 'Larger please')
  click(c.byName('Add comment'))
  await c.settle()
  assert.equal(sideClosed(c), false)
  assert.equal(c.$('.dc-tab.dc-on')!.textContent!.startsWith('Review'), true)
})

test('a panel the person closed stays closed after a comment, says where it is, and reopens on Comments', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  click(c.byName('Side panel'))
  assert.equal(sideClosed(c), true)
  typeInto(c, pick(c).querySelector('textarea')!, 'Larger please')
  click(c.byName('Add comment'))
  await c.settle()
  assert.equal(sideClosed(c), true)
  await c.settle(50)
  assert.ok(c.$('.dc-toast')!.textContent!.includes('Comment saved'))
  c.$('.dc-toast')!.remove()
  typeInto(c, pick(c).querySelector('textarea')!, 'And smaller')
  click(c.byName('Add comment'))
  await c.settle(50)
  assert.equal(c.$('.dc-toast'), null, 'only the first comment of a design says where it went')
  click(c.byName('Side panel'))
  assert.equal(c.$('.dc-tab.dc-on')!.textContent!.startsWith('Review'), true)
})

test('Design it is disabled until the brief has text', async () => {
  const c = await mount()
  c.handle.startNew()
  await c.settle(20)
  const submit = c.byName('Create')
  assert.equal(submit.disabled, true)
  typeInto(c, c.$('.dc-modal textarea') as HTMLTextAreaElement, 'A landing page')
  assert.equal(submit.disabled, false)
  typeInto(c, c.$('.dc-modal textarea') as HTMLTextAreaElement, '   ')
  assert.equal(submit.disabled, true)
})

test('Send shows the comments in plain words; the request with its commands is behind a disclosure', async () => {
  const c = await mount()
  withSheet(c)
  click(sendButton(c))
  await c.settle()
  const body = c.$('.dc-sheet pre')!.textContent!
  assert.match(body, /^1 comment on /)
  assert.ok(!/node |dc\.mjs|data-dc-id/.test(body), body)
  assert.equal(c.$('.dc-sheet details summary')!.textContent, 'Show what the agent will read')
  assert.match(c.$('.dc-sheet details pre')!.textContent!, /dc\.mjs resolve/)
  click(sheetButton(c, 'Cancel'))
  await c.settle()
})

test('P turns Preview off again and goes back to the tool it came from', async () => {
  const c = await mount()
  click(c.$('[data-tool="comment"]')!)
  assert.equal(c.root.dataset.mode, 'comment')
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'preview')
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'comment')
  press(c, c.root, 'p')
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'comment')
})

test('an unreadable design says so in the side panel and blanks the zoom readout', async () => {
  const c = await mount({ comments: [], tweaks: [], error: 'landing/design.json is not valid JSON: x (line 3 column 5)' })
  click(c.byName('Side panel'))
  assert.ok(c.$('.dc-side-empty')!.textContent!.includes("can't be read"))
  assert.equal(zoom(c), '–')
  assert.equal(c.$('.dc-side-foot')!.hidden, true)
})

test('the tweak footer has one primary action: asking for tweaks, then Apply once a value changes (R7)', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  click(c.byName('Tweaks'))
  const foot = c.$('.dc-tweak-foot')!
  const primary = () => [...foot.querySelectorAll('.dc-btn.dc-primary')].map((b) => b.textContent!.trim())
  const quiet = () => [...foot.querySelectorAll('.dc-tweak-quiet button')].map((b) => b.textContent!.trim())
  assert.deepEqual(primary(), ['Ask the agent for tweaks'])
  assert.deepEqual(quiet(), [])
  // Changing the badge switch: Apply becomes the one primary action; Reset and asking drop to text buttons.
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  assert.deepEqual(primary(), ['Send tweaks…'])
  assert.deepEqual(quiet(), ['Reset', 'Ask the agent for tweaks'])
  assert.ok(c.$$('.dc-tweak-quiet .dc-btn').every((b) => b.classList.contains('dc-ghost')), 'the text buttons are quiet')
  // Reset puts the one primary action back.
  click(c.byName('Reset'))
  assert.deepEqual(primary(), ['Ask the agent for tweaks'])
  assert.deepEqual(quiet(), [])
  // The footer's text starts on the same left edge as the tweak rows' text.
  const win = c.dom.win as unknown as { getComputedStyle(node: Element): { paddingLeft: string } }
  assert.equal(win.getComputedStyle(foot).paddingLeft, win.getComputedStyle(c.$('.dc-tweaks')!).paddingLeft)
})

test('an empty tweak list cannot send values and can ask for controls', async () => {
  const c = await mount({ comments: [], tweaks: [] })
  click(c.byName('Tweaks'))
  const send = c.byName('Send tweaks…') as HTMLButtonElement
  const ask = c.byName('Ask the agent for tweaks') as HTMLButtonElement
  assert.equal(send.disabled, true)
  assert.equal(ask.disabled, false)
})

const spots = (c: Mounted) => c.$$('.dc-board').map((b) => `${b.style.left},${b.style.top}`)
const worldView = (c: Mounted) => {
  const [x, y, z] = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([\d.e-]+)\)/.exec(c.$('.dc-world')!.style.transform)!.slice(1).map(Number)
  return { x: x!, y: y!, zoom: z! }
}

test('boards keep their place when the zoom, Preview or Fit change (N2)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const before = spots(c)
  click(c.byName('Zoom in (+ or =)'))
  click(c.byName('Zoom in (+ or =)'))
  await c.settle(400)
  assert.deepEqual(spots(c), before)
  press(c, c.root, 'p')
  await c.settle(500)
  click(c.byName('Fit to window (0)'))
  await c.settle(400)
  assert.deepEqual(spots(c), before)
})

test('jumping to a board lands with the board and its label inside the viewport (N1)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  c.$$('.dc-board-label')[7]!.dispatchEvent(new c.dom.win.MouseEvent('dblclick', { bubbles: true }) as unknown as Event)
  await c.settle(600)
  const v = worldView(c)
  const wrap = c.$$('.dc-board')[7]!
  const top = v.y + (parseFloat(wrap.style.top) - 32) * v.zoom
  const bottom = v.y + (parseFloat(wrap.style.top) + parseFloat(wrap.style.height)) * v.zoom
  assert.ok(top >= 0, `top ${top}`)
  assert.ok(bottom <= c.$('.dc-viewport')!.clientHeight, `bottom ${bottom}`)
})

test('a second press on a label is the double-click, even when the first press moved the board (Q4)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const label = c.$$('.dc-board-label')[3]!
  // As Chromium sends them: detail is 0 on every pointerdown.
  const down = () => label.dispatchEvent(new c.dom.win.MouseEvent('pointerdown', { bubbles: true, button: 0, detail: 0, clientX: 50, clientY: 50 }) as unknown as Event)
  down()
  down()
  await c.settle(500)
  assert.equal(zoom(c), '100%')
})

test('every label in a row shows the same form (N11)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const rows = new Map<string, string[]>()
  for (const b of c.$$('.dc-board')) {
    const form = b.querySelector('.dc-board-name')!.textContent!
    rows.set(b.style.top, [...(rows.get(b.style.top) ?? []), /^\d+$/.test(form) ? 'number' : 'text'])
  }
  for (const forms of rows.values()) assert.equal(new Set(forms).size, 1, forms.join())
})

test('a board press from the page waits out the double-click window, then a double-click opens the board (R1)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const start = worldView(c)
  press(c, c.root, 'v')
  fromPage(c, 'p3', { type: 'board-press' })
  await c.settle(100)
  assert.deepEqual(worldView(c), start, 'the first press does not move the canvas under the pointer')
  fromPage(c, 'p3', { type: 'board-open' })
  await c.settle(600)
  assert.equal(zoom(c), '100%')
})

test('a label press that only clicks does not glide before a second press can land (R1)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const start = worldView(c)
  const label = c.$$('.dc-board-label')[3]!
  label.dispatchEvent(new c.dom.win.MouseEvent('pointerdown', { bubbles: true, button: 0, detail: 0, clientX: 50, clientY: 50 }) as unknown as Event)
  label.dispatchEvent(new c.dom.win.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 50, clientY: 50 }) as unknown as Event)
  await c.settle(100)
  assert.deepEqual(worldView(c), start)
})

test('a single click on a board at overview zoom leaves the view unchanged and only rings the board (S1)', async () => {
  const c = await mount({ artboards: phones(30) })
  await c.settle(100)
  await loadAll(c)
  press(c, c.root, '0')
  await c.settle(400)
  assert.ok(parseInt(zoom(c)!, 10) < 25, `overview zoom ${zoom(c)}`)
  press(c, c.root, 'v')
  const start = worldView(c)
  const label = c.$$('.dc-board-label')[3]!
  label.dispatchEvent(new c.dom.win.MouseEvent('pointerdown', { bubbles: true, button: 0, detail: 0, clientX: 50, clientY: 50 }) as unknown as Event)
  label.dispatchEvent(new c.dom.win.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 50, clientY: 50 }) as unknown as Event)
  await c.settle(500)
  assert.deepEqual(worldView(c), start, 'a single click leaves the camera alone')
  assert.ok(label.closest('.dc-board')!.classList.contains('dc-focus'), 'the board is rung')
  fromPage(c, 'p3', { type: 'board-press' })
  await c.settle(500)
  assert.deepEqual(worldView(c), start, 'a press from the page leaves the camera alone too')
})

test('a design with more than four boards says how to open one, once (R1)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  assert.match(c.$('.dc-toast')!.textContent!, /Double-click a board to zoom in/)
  c.$('.dc-toast')!.remove()
  press(c, c.root, '1')
  press(c, c.root, '0')
  await c.settle(400)
  assert.equal(c.$('.dc-toast'), null, 'not again in the same session')
})

test('toggling the side panel never moves a board (R2)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const before = spots(c)
  click(c.byName('Side panel'))
  await c.settle(300)
  click(c.byName('Side panel'))
  await c.settle(300)
  assert.deepEqual(spots(c), before)
})

test('a row shows the size on every label or on none (R10)', async () => {
  const c = await mount({ artboards: phones(10) })
  await c.settle(100)
  const rows = new Map<string, boolean[]>()
  c.$$('.dc-board').forEach((wrap) => {
    const size = wrap.querySelector('.dc-board-label > span:last-child') as HTMLElement | null
    rows.set(wrap.style.top, [...(rows.get(wrap.style.top) ?? []), !!size && !size.hidden])
  })
  for (const [top, shown] of rows) assert.ok(shown.every((s) => s === shown[0]), `row ${top}: ${shown}`)
})

/** The zoom messages a board's page receives, as the runtime would see them. */
function spyZoom(c: Mounted, id: string) {
  const frame = c.$(`[data-board="${id}"] iframe`) as HTMLIFrameElement
  const got: { open: boolean; whole: boolean }[] = []
  const win = frame.contentWindow as unknown as { postMessage: (m: { type: string; open: boolean; whole: boolean }) => void }
  win.postMessage = (m) => {
    if (m.type === 'zoom') got.push({ open: m.open, whole: m.whole })
  }
  return got
}

test('a phone at 100% on a wide editor keeps text editing; at fit zoom on 19 boards a double-click opens it (R1)', async () => {
  const c = await mount({ artboards: phones(19) })
  await c.settle(100)
  await loadAll(c)
  // The page has reported ready once (a second ready would be the page loading itself again), so the zoom it is sent is the one each change sends.
  const got = spyZoom(c, 'p3')
  press(c, c.root, '1')
  await c.settle(100)
  assert.equal(got.at(-1)!.open, false, 'at 100% the board is tall, so a double-click edits text')
  press(c, c.root, '0')
  await c.settle(400)
  assert.equal(got.at(-1)!.open, true, 'back at fit the flag follows')
})

test('a remembered open panel stays shut for a design with no comments and no tweaks, and opens on the tab with items', async () => {
  unmount(m)
  m = await mountFake(Window, { comments: [], tweaks: [] }, { initialSide: true })
  assert.equal(sideClosed(m), true)
  unmount(m)
  m = await mountFake(Window, { comments: [], tweaks: TWEAKS }, { initialSide: true })
  assert.equal(sideClosed(m), false)
  assert.equal(m.$('.dc-tab.dc-on')!.textContent!.startsWith('Tweaks'), true)
})

test('only one board keeps a Move selection: a selection in one board clears the others', async () => {
  const c = await mount()
  const posts: Record<string, string[]> = { home: [], pricing: [] }
  for (const id of ['home', 'pricing']) {
    const frame = c.$(`[data-board="${id}"] iframe`) as HTMLIFrameElement
    ;(frame.contentWindow as unknown as { postMessage: (message: { type: string }) => void }).postMessage = (message) => void posts[id]!.push(message.type)
    fromPage(c, id, { type: 'ready', height: 600 })
  }
  posts.home = []
  posts.pricing = []
  fromPage(c, 'pricing', { type: 'selected' })
  assert.ok(posts.home!.includes('clear-selection'))
  assert.ok(!posts.pricing!.includes('clear-selection'))
})

test('the error card shows no group headings or boards left from the design before', async () => {
  unmount(m)
  const grouped = makeFake().state.artboards.map((b) => ({ ...b, group: 'Phones' }))
  m = await mountFake(Window, { artboards: grouped })
  assert.ok(m.$('.dc-group-head'))
  m.fake.state.error = 'design.json is cut off'
  m.fake.state.version++
  m.handle.refresh(['landing'], true)
  await m.settle(80)
  assert.equal(m.$$('.dc-group-head').length, 0)
  assert.equal(m.$$('[data-board]').length, 0)
})

// ---- Redesign wave 1b: canvas chrome ----

test('the header holds the title picker, the facts chip and the right-hand buttons; the tools live in the dock', async () => {
  const c = await mount()
  const header = c.$('.dc-toolbar')!
  assert.ok(header.querySelector('.dc-picker'))
  assert.equal(header.querySelector('.dc-chip')!.textContent, '2 artboards · High fidelity')
  assert.equal(header.querySelectorAll('[data-tool]').length, 0, 'no tools in the header')
  assert.equal(c.byName('History').hasAttribute('disabled'), false)
  assert.ok(c.byName('More'))
  assert.ok(c.byName('Side panel'))
  const dock = c.$('.dc-dock')!
  assert.deepEqual([...dock.querySelectorAll('[data-tool]')].map((b) => (b as HTMLElement).dataset.tool), ['move', 'hand', 'comment', 'preview'])
  assert.ok(dock.querySelector('.dc-zoom'))
  assert.ok(dock.contains(c.byName('Zoom in (+ or =)')) && dock.contains(c.byName('Fit to window (0)')))
})

test('the state pill takes no room until setStatePill gives it text, and clears again', async () => {
  const c = await mount({ comments: [makeComment(3, 'resolved', 'Fix the typo')] })
  const pill = c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement
  assert.equal(pill.hidden, true)
  c.handle.setStatePill('Claude resolved 2 · review', 'needs')
  assert.equal(pill.hidden, false)
  assert.equal(pill.textContent, 'Claude resolved 2 · review')
  assert.equal(pill.dataset.tone, 'needs')
  c.handle.setStatePill(null)
  assert.equal(pill.hidden, true)
})

test('the tabs follow the W3C tab pattern: arrows and Home/End move and select, one tab stop, a tabpanel each', async () => {
  const c = await mount()
  const [review, tweaks, checks] = c.$$('.dc-tab')
  assert.equal(c.$('[role="tablist"]')!.contains(review!), true)
  assert.deepEqual([review!.tabIndex, tweaks!.tabIndex], [0, -1], 'only the selected tab is a tab stop')
  assert.equal(review!.getAttribute('aria-controls'), c.$('[role="tabpanel"]:not([hidden])')!.id)
  review!.focus()
  press(c, review!, 'ArrowRight')
  assert.equal(tweaks!.getAttribute('aria-selected'), 'true')
  assert.equal(c.dom.document.activeElement, tweaks)
  assert.equal(c.$('#dc-pane-tweaks')!.hidden, false)
  press(c, tweaks!, 'Home')
  assert.equal(review!.getAttribute('aria-selected'), 'true')
  press(c, review!, 'End')
  assert.equal(checks!.getAttribute('aria-selected'), 'true', 'End goes to the last of the three tabs')
  press(c, checks!, 'ArrowLeft')
  assert.equal(tweaks!.getAttribute('aria-selected'), 'true')
  press(c, tweaks!, 'ArrowLeft')
  assert.equal(review!.getAttribute('aria-selected'), 'true')
  press(c, review!, 'ArrowLeft')
  assert.equal(checks!.getAttribute('aria-selected'), 'true', 'Left from the first wraps to the last')
  press(c, checks!, 'ArrowRight')
  assert.equal(review!.getAttribute('aria-selected'), 'true', 'Right from the last wraps to the first')
  assert.equal(c.$('#dc-pane-review')!.getAttribute('aria-labelledby'), review!.id)
})

test('the Comment tool carries the count of unsent comments', async () => {
  const c = await mount()
  const badge = c.$('[data-tool="comment"] .dc-badge')!
  assert.equal(badge.textContent, '1')
  assert.equal(badge.parentElement!.getAttribute('aria-pressed'), 'false')
})

test('the side panel has Review, Tweaks and Checks tabs and no close button; the header button toggles it', async () => {
  const c = await mount()
  assert.deepEqual(c.$$('.dc-tab').map((b) => b.textContent), ['Review2', 'Tweaks3', 'Checks'], 'each tab carries its count; Checks has none until it has found something')
  assert.deepEqual(c.$$('.dc-tab').map((b) => b.getAttribute('role')), ['tab', 'tab', 'tab'])
  assert.deepEqual(c.$$('.dc-tab').map((b) => b.getAttribute('aria-selected')), ['true', 'false', 'false'])
  assert.equal(c.$('.dc-side .dc-close'), null)
})

test('a Review card shows the breadcrumb line and the note, and unsent ones are drafts', async () => {
  const c = await mount()
  const drafts = c.$$('.dc-item.dc-draft')
  assert.equal(drafts.length, 1)
  assert.ok(drafts[0]!.querySelector('.dc-item-where')!.textContent!.includes(' · '), 'element then artboard')
  assert.equal(drafts[0]!.querySelector('.dc-item-body')!.textContent, 'Make the title bigger')
})

test('Send is a split button: the caret lists the agents and the pick goes to the sheet', async () => {
  const c = await mount()
  const caret = c.$('[data-testid="design-canvas-send-menu"]') as HTMLButtonElement
  assert.equal(caret.disabled, false)
  click(caret)
  await c.settle(20)
  const items = c.$$('.dc-popup .dc-menu-pick').map((b) => b.textContent!.trim())
  assert.ok(items[0]!.startsWith('Claude'), items.join('|'))
  assert.ok(items.some((label) => label.includes('#t2')))
  assert.equal(items[items.length - 1], 'Choose in the next step')
  click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.includes('#t2'))!)
  assert.equal(c.$('.dc-popup'), null, 'the menu closes on a pick')
  assert.equal((c.$('[data-testid="design-canvas-send"]') as HTMLElement).textContent!.trim(), 'Send 1 to Claude')
  click(c.$('[data-testid="design-canvas-send"]')!)
  await c.settle(20)
  assert.equal(c.fake.called('sendToAgent')[0]!.args[3], 't2', 'the sheet opens with that agent chosen')
})

test('D7: the Send menu\'s check sits on the running agent that drew the design; "Choose in the next step" only when none qualifies, or when picked', async () => {
  const c = await mount()
  const caret = c.$('[data-testid="design-canvas-send-menu"]') as HTMLButtonElement
  const checked = () => c.$$('.dc-popup .dc-menu-pick').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent!.trim())
  const open = async () => { click(caret); await c.settle(20) }
  // No agent drew this design and two are running: nothing qualifies.
  await open()
  assert.deepEqual(checked(), ['Choose in the next step'])
  press(c, c.$('.dc-popup')!, 'Escape')
  // The first agent drew it (its session is recorded): it is the default, as the sheet would preselect it.
  c.fake.api.sendAgents = async () => ({
    rows: [
      { terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' },
      { terminalId: 't2', title: 'Reviewer', agent: 'claude', state: 'working', sessionId: 's2' },
    ],
    preferred: 'claude:s1', nativePicker: false,
  })
  await open()
  assert.equal(checked().length, 1)
  assert.ok(checked()[0]!.startsWith('Claude'), checked().join('|'))
  // Picking "Choose in the next step" on purpose moves the check there.
  click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.trim() === 'Choose in the next step')!)
  await open()
  assert.deepEqual(checked(), ['Choose in the next step'])
})

test('the Send menu closes on Escape and the More menu offers the design actions, New design and guides', async () => {
  const c = await mount()
  click(c.$('[data-testid="design-canvas-send-menu"]')!)
  await c.settle(20)
  assert.ok(c.$('.dc-popup'))
  press(c, c.$('.dc-popup')!, 'Escape')
  assert.equal(c.$('.dc-popup'), null)
  click(c.byName('More'))
  assert.deepEqual(c.$$('.dc-popup .dc-menu-pick').map((b) => b.textContent!.trim()), ['Rename', 'Export', 'Export as HTML', 'Build this design…', 'Import design…', 'New design', 'Layout guides (Shift+G)', 'Delete'])
  click(c.$$('.dc-popup .dc-menu-pick')[6]!)
  assert.equal(c.byName('Layout guides (Shift+G)').getAttribute('aria-pressed'), 'true')
})

test('Export: a Save As the person cancels says nothing, one that saved says Exported (review U4)', async () => {
  const c = await mount()
  let answer: 'saved' | 'cancelled' = 'cancelled'
  const files = { async saveAs() { return { status: answer } } }
  // The real api and the real save step; only the worker's answer and Orca's dialog are stand-ins.
  const request = async (name: string) => (name === 'dc.export' ? { chunk: btoa('zip'), offset: 3, done: true, fileName: 'landing.zip' } : {})
  c.fake.api.exportDesign = createApi('w1', request as never, { saveFile: (name, bytes) => saveZip(files, name, bytes) }).exportDesign
  const exportIt = async () => {
    click(c.byName('More'))
    click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.trim() === 'Export')!)
    await c.settle(40)
  }
  await exportIt()
  assert.equal(c.$('.dc-toast'), null, 'cancelled: no toast, neither Exported nor an error')
  answer = 'saved'
  await exportIt()
  assert.equal(c.$('.dc-toast')!.textContent!.trim(), 'Exported landing.zip')
})

test('with no designs the empty canvas shows the three steps and both ways in, with the dock dimmed', async () => {
  const c = await mount()
  c.fake.api.listDesigns = async () => ({ initialized: true, designs: [], version: 'empty' })
  c.handle.refresh([], true)
  await c.settle(60)
  const start = c.$('[data-testid="design-canvas-start"]')!
  assert.equal(start.querySelector('h2')!.textContent, 'Nothing drawn yet')
  assert.equal(start.querySelectorAll('.dc-lane li').length, 3)
  assert.deepEqual([...start.querySelectorAll('.dc-cta button')].map((b) => b.textContent!.trim()), ['New design', 'Import a .zip'])
  assert.ok(c.root.classList.contains('dc-none'))
  click(start.querySelector('.dc-cta .dc-primary')!)
  assert.ok(c.$('[data-testid="design-canvas-new"]'), 'New design opens the brief card')
})

// ---- Redesign wave 2b: canvas review data ----

const reasons = (over: Partial<{ unsent: number; resolved: number; changedArtboards: string[]; isNew: boolean }> = {}) => ({ unsent: 0, resolved: 0, changedArtboards: [], isNew: false, ...over })
const status = (over: Record<string, unknown>) =>
  ({ ws: 'w', agent: { state: 'working', agent: 'claude', name: 'Claude', terminalId: 't', since: 1 }, drawing: null, counts: { designs: 1, toSend: 0, needsYou: 0, working: 1 }, banner: {}, designs: [], ...over }) as never
const sentOne = (n: number, body: string, resolution?: string) => ({ ...makeComment(n, resolution ? 'resolved' : 'sent', body), sentAt: Date.now() - 20 * 60_000, ...(resolution ? { resolution, resolvedAt: Date.now() } : {}) })

test('opening a design calls opened once, and the artboards it says changed carry a Changed tag', async () => {
  const c = await mount({ openedState: reasons({ changedArtboards: ['pricing'], resolved: 2 }) })
  assert.equal(c.fake.called('opened').length, 0, 'it waits 1.5 s')
  await c.settle(1600)
  assert.equal(c.fake.called('opened').length, 1)
  assert.deepEqual(c.fake.called('opened')[0]!.args, ['landing'])
  const tags = c.$$('.dc-changed').filter((node) => !node.hidden)
  assert.equal(tags.length, 1)
  assert.equal(tags[0]!.textContent, 'Changed')
  assert.ok(c.$('[data-board="pricing"] .dc-changed') && !(c.$('[data-board="pricing"] .dc-changed') as HTMLElement).hidden)
  assert.equal((c.$('[data-board="home"] .dc-changed') as HTMLElement).hidden, true)
})

test('a Changed tag goes when the person presses that board, and the pill says what changed meanwhile', async () => {
  const c = await mount({ openedState: reasons({ changedArtboards: ['pricing', 'home'], resolved: 2 }) })
  await c.settle(1600)
  const pill = c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement
  assert.equal(pill.textContent, 'The agent resolved 2 · review')
  assert.equal(pill.dataset.tone, 'done', 'what the agent finished reads as done (green), not as a demand')
  c.handle.setWorkspaceStatus(status({ agent: { state: 'idle', agent: 'claude', name: 'Claude', terminalId: 't', since: 1 } }))
  assert.equal(pill.textContent, 'Claude resolved 2 · review')
  fromPage(c, 'pricing', { type: 'board-press' })
  assert.equal((c.$('[data-board="pricing"] .dc-changed') as HTMLElement).hidden, true)
  assert.equal((c.$('[data-board="home"] .dc-changed') as HTMLElement).hidden, false)
})

test('a design never opened is new: no Changed tags and no pill', async () => {
  const c = await mount({ openedState: reasons({ changedArtboards: ['pricing', 'home'], isNew: true }) })
  await c.settle(1600)
  assert.equal(c.$$('.dc-changed').filter((node) => !node.hidden).length, 0)
  assert.ok(!/changed|resolved/.test((c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement).textContent!))
})

test('the pill names the agent that drew the design when none is running', async () => {
  const c = await mount({ openedState: reasons({ resolved: 2 }) })
  await c.settle(1600)
  c.handle.setWorkspaceStatus(status({ agent: { state: 'none', agent: null, name: '', terminalId: null, since: null }, drewBy: 'Codex' }))
  assert.equal((c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement).textContent, 'Codex resolved 2 · review')
})

test('the pill follows dc.status: revising with the comments done, then the unsent count, then nothing', async () => {
  const c = await mount({ comments: [makeComment(1, 'pending', 'a'), makeComment(2, 'pending', 'b'), makeComment(3, 'pending', 'c')] })
  const pill = c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement
  assert.equal(pill.textContent, '3 not sent yet')
  assert.equal(pill.dataset.tone, 'needs', 'comments not sent yet are the warning state')
  const drawing = { slug: 'landing', title: 'Landing page', mode: 'revising', artboards: [], position: 1, total: 2, comments: { done: 1, total: 3 } }
  c.handle.setWorkspaceStatus(status({ drawing }))
  assert.equal(pill.textContent, 'Claude is revising · 1 of 3')
  assert.equal(pill.dataset.tone, 'live')
  c.handle.setWorkspaceStatus(status({ agent: { state: 'idle', agent: 'claude', name: 'Claude', terminalId: 't', since: 1 } }))
  assert.equal(pill.textContent, '3 not sent yet')
})

test('the pill names the agent revising the design, not another agent of the workspace that waits for an answer', async () => {
  const c = await mount({ comments: [makeComment(1, 'pending', 'a'), makeComment(2, 'pending', 'b'), makeComment(3, 'pending', 'c')] })
  const pill = c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement
  const drawing = { slug: 'landing', title: 'Landing page', mode: 'revising', artboards: [], position: 1, total: 2, comments: { done: 1, total: 3 } }
  const codex = { state: 'needs-answer', agent: 'codex', name: 'Codex', terminalId: 'tx', since: 1 }
  c.handle.setWorkspaceStatus(status({ drawing, agent: codex, run: { state: 'working', agent: 'claude', name: 'Claude', terminalId: 't', since: 1 } }))
  assert.equal(pill.textContent, 'Claude is revising · 1 of 3')
})

test('the pill is empty when idle and clean', async () => {
  const c = await mount({ comments: [] })
  assert.equal((c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement).hidden, true)
})

test('the Review tab is a thread: not sent yet first, then each round with the agent’s note', async () => {
  const done = sentOne(1, 'Headline is too long', 'Cut it down.')
  const open = sentOne(2, 'Default to yearly')
  const draft = makeComment(3, 'pending', 'Toggle is too small')
  const c = await mount({
    comments: [done, open, draft],
    rounds: { notSent: [draft], rounds: [{ n: 1, sentAt: Date.now() - 20 * 60_000, request: 'r.md', comments: [done, open] }] },
  })
  const heads = c.$$('.dc-side-section').map((node) => node.textContent)
  assert.deepEqual(heads, ['Not sent yet1', 'Round 1sent 20m ago'])
  const cards = c.$$('.dc-item')
  assert.deepEqual(cards.map((card) => card.dataset.comment), [draft.id, done.id, open.id])
  assert.ok(cards[0]!.classList.contains('dc-draft'))
  assert.ok(cards[1]!.classList.contains('dc-dim'), 'resolved is dimmed')
  assert.ok(cards[1]!.querySelector('.dc-item-done'), 'with a check')
  assert.equal(cards[1]!.querySelector('.dc-resolved-note')!.textContent, 'The agentResolvedCut it down.', 'the agent\'s note: who, a Resolved pill, then what it did')
  assert.ok(!cards[2]!.classList.contains('dc-dim'))
})

test('a thread card reveals its comment; a comment sent since the rounds were read still shows, outside any round', async () => {
  const sent = sentOne(1, 'Sent one')
  const fresh = sentOne(2, 'Marked sent a moment ago')
  const c = await mount({ comments: [sent, fresh], rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now() - 60_000, request: null, comments: [sent] }] } })
  assert.equal(c.$$('.dc-item').length, 2)
  assert.deepEqual(c.$$('.dc-side-section').map((node) => node.dataset.round), ['1', undefined], 'the loose one is not a Round')
  click(c.$$('.dc-item')[0]!)
  await c.settle(300)
  assert.ok(popoverNode(c), 'the comment opens on the canvas')
})

test('the history button opens the Review tab at the rounds, or says there are none', async () => {
  const sent = sentOne(1, 'Sent one')
  const c = await mount({ comments: [sent], rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now(), request: null, comments: [sent] }] }, tweaks: [] })
  click(c.byName('History'))
  assert.ok(c.$('.dc-side [data-round="1"]'))
  assert.equal(c.dom.document.activeElement, c.$('[data-round="1"]'))
  unmount(m)
  const none = await mount({ comments: [] })
  click(none.byName('History'))
  assert.ok(none.$('.dc-toast'))
})

test('unsent pins and cards take the Pin colour setting', async () => {
  const c = await mount()
  c.handle.setPinColor('#6d28d9')
  assert.equal(c.root.style.getPropertyValue('--dc-pin'), '#6d28d9')
})

test('a comment in no round goes under a plain Resolved group with no sent time; only dc.rounds makes a Round', async () => {
  const sent = sentOne(1, 'Sent one')
  const byPerson = { ...makeComment(2, 'resolved', 'Resolved while unsent'), resolvedAt: Date.now() }
  const c = await mount({ comments: [sent, byPerson], rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now() - 60_000, request: null, comments: [sent] }] } })
  assert.deepEqual(c.$$('.dc-side-section').map((node) => node.textContent), ['Round 1sent 1m ago', 'Resolved1'])
  assert.equal(c.$$('.dc-side-section')[1]!.dataset.round, undefined)
})

test('before dc.rounds answers the thread is drawn from the comments alone, without a Round', async () => {
  const sent = sentOne(1, 'Sent one')
  let release!: () => void
  const c = await mount({ comments: [sent, makeComment(2, 'pending', 'Draft')], roundsHold: new Promise<void>((resolve) => (release = resolve)), rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now(), request: null, comments: [sent] }] } })
  assert.deepEqual(c.$$('.dc-side-section').map((node) => node.textContent), ['Not sent yet1', 'Sent to the agent1'])
  release()
  await c.settle()
  assert.deepEqual(c.$$('.dc-side-section').map((node) => node.textContent), ['Not sent yet1', 'Round 1sent just now'])
})

test('opening the Review tab clears the Claude resolved pill; a failed opened is tried again', async () => {
  const c = await mount({ comments: [], openedState: reasons({ resolved: 2 }) })
  await c.settle(1600)
  const pill = c.$('.dc-toolbar .dc-pill:not(.dc-chip)') as HTMLElement
  assert.equal(pill.hidden, false)
  click(c.byName('Review'))
  assert.equal(pill.hidden, true)
  c.fake.failNext('opened', new Error('down'))
  c.fake.state.version++
  c.handle.refresh(['landing'], false)
  await c.settle(1700)
  c.fake.state.version++
  c.handle.refresh(['landing'], false)
  await c.settle(1700)
  assert.ok(c.fake.called('opened').length >= 3, 'the failed call was retried')
})

test('sendUnsent (the panel\'s Send) opens the send flow for the comments not sent yet', async () => {
  const c = await mount()
  await c.handle.sendUnsent('landing')
  const sends = c.fake.called('sendToAgent')
  assert.equal(sends.length, 1)
  assert.equal(sends[0]!.args[1], 'comments')
  assert.match(String(sends[0]!.args[0]), /Make the title bigger/)
})

test('sendUnsent does nothing for a design with nothing unsent, or one that is gone', async () => {
  const c = await mount({ comments: [makeComment(1, 'sent', 'Use the brand color'), makeComment(2, 'resolved', 'Fix the typo')] })
  await c.handle.sendUnsent('landing')
  assert.equal(c.fake.called('sendToAgent').length, 0)
  const d = await mountFake(Window, {})
  try {
    await d.handle.sendUnsent('no-such-design')
    assert.equal(d.fake.called('sendToAgent').length, 0)
    assert.equal(d.$('.dc-picker')!.textContent!.trim(), 'Landing page', 'the design shown stays')
  } finally {
    unmount(d)
  }
})

// ---- QA5 batch M: the canvas at Orca's real width ----

/** happy-dom has no container queries: this stands in for `.dc-side` floating over the canvas at a narrow editor. */
const floatSide = (c: Mounted) => ((c.$('.dc-side') as HTMLElement).style.position = 'absolute')

test('P1: a floating side panel is reserved by Fit and the dock centres in the part still visible', async () => {
  const c = await mount()
  await c.settle(100)
  const side = c.$('.dc-side') as HTMLElement
  const stage = c.$('.dc-stage') as HTMLElement
  if (!side.classList.contains('dc-closed')) click(c.byName('Side panel'))
  press(c, c.root, '0')
  await c.settle(400)
  const full = parseInt(zoom(c)!)
  assert.equal(stage.style.getPropertyValue('--dc-covered'), '0px')
  floatSide(c)
  click(c.byName('Side panel'))
  assert.equal(stage.style.getPropertyValue('--dc-covered'), '300px', 'the dock is centred in what the panel leaves')
  press(c, c.root, '0')
  await c.settle(400)
  assert.ok(parseInt(zoom(c)!) < full, `Fit reserves the panel: ${full}% → ${zoom(c)}`)
})

test('P1: a press on the canvas keeps a floating panel while a comment popover is open', async () => {
  const c = await mount()
  await c.settle(100)
  floatSide(c)
  const side = c.$('.dc-side')!
  if (side.classList.contains('dc-closed')) click(c.byName('Side panel'))
  pick(c)
  const down = () => c.$('.dc-viewport')!.dispatchEvent(new c.dom.win.MouseEvent('pointerdown', { bubbles: true, button: 0 }) as unknown as Event)
  down()
  assert.ok(!side.classList.contains('dc-closed'), 'the popover holds the panel open')
  press(c, c.root, 'Escape')
  assert.equal(popoverNode(c), null)
  down()
  assert.ok(side.classList.contains('dc-closed'), 'with no popover a press on the canvas puts the panel away')
})

test('P3: with no designs the header still names "New design" and the stale zoom readout is gone', async () => {
  const c = await mount()
  c.fake.api.listDesigns = async () => ({ initialized: true, designs: [], version: 'empty' })
  c.handle.refresh([], true)
  await c.settle(60)
  const picker = c.$('.dc-picker') as HTMLElement
  assert.equal(picker.hidden, false)
  assert.equal(picker.textContent!.trim(), 'New design')
  click(picker)
  assert.ok(c.$('[data-testid="design-canvas-new"]'), 'it opens the brief card')
})

test('P9: History with the Review tab already showing flashes the latest round', async () => {
  const sent = sentOne(1, 'Sent one')
  const c = await mount({ comments: [sent], rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now(), request: null, comments: [sent] }] }, tweaks: [] })
  click(c.byName('History'))
  const round = c.$('[data-round="1"]')!
  round.classList.remove('dc-round-flash')
  click(c.byName('History'))
  assert.ok(round.classList.contains('dc-round-flash'))
})

test('M2: the dock drops − and + first, then guides, then Hand and Preview, and never draws over the panel', async () => {
  const c = await mount()
  await c.settle(100)
  const dock = c.$('.dc-dock') as HTMLElement
  const viewportEl = c.$('.dc-viewport') as HTMLElement
  const widths = [330, 320, 290, 200]
  Object.defineProperty(dock, 'offsetWidth', { configurable: true, get: () => widths[Number(dock.dataset.compact ?? 0)] })
  floatSide(c)
  const side = c.$('.dc-side')!
  if (!side.classList.contains('dc-closed')) click(c.byName('Side panel'))
  const open = () => { if (!side.classList.contains('dc-closed')) click(c.byName('Side panel')); click(c.byName('Side panel')) }
  Object.defineProperty(viewportEl, 'clientWidth', { configurable: true, get: () => 620 })
  open()
  assert.equal(dock.dataset.compact, '2', 'room 304: − and + go, then guides')
  Object.defineProperty(viewportEl, 'clientWidth', { configurable: true, get: () => 560 })
  open()
  assert.equal(dock.dataset.compact, '3', 'room 244: Hand and Preview go too')
  assert.ok(!c.root.classList.contains('dc-dock-away'))
  // M3: below that the dock gives way to the header's zoom buttons.
  Object.defineProperty(viewportEl, 'clientWidth', { configurable: true, get: () => 420 })
  open()
  assert.ok(c.root.classList.contains('dc-dock-away'))
  const head = c.byName('Zoom in')
  assert.equal(head.hidden, false)
  const before = zoom(c)
  click(head)
  assert.ok(parseInt(zoom(c)!) > parseInt(before!), `${before} → ${zoom(c)}`)
})

test('M2: opening a floating panel at the last Fit fits the design to what is left', async () => {
  const c = await mount()
  await c.settle(100)
  floatSide(c)
  const side = c.$('.dc-side')!
  if (!side.classList.contains('dc-closed')) click(c.byName('Side panel'))
  press(c, c.root, '0')
  await c.settle(400)
  const full = parseInt(zoom(c)!)
  click(c.byName('Side panel'))
  await c.settle(400)
  assert.ok(parseInt(zoom(c)!) < full, `${full}% → ${zoom(c)}`)
})

/** Waits, checking every 10 ms, until `ok()` holds: for a change the canvas makes on its own timers, not a fixed time. */
async function until(ok: () => boolean, ms = 3000): Promise<void> {
  for (let waited = 0; !ok() && waited < ms; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10))
}

test('D6: the first fit waits for the stage\'s final size, and is the same fit as pressing Fit; later resizes keep the zoom', async () => {
  // The first fit follows the stage for 800 ms after the design opens. A fixed short wait could fall after that on a busy machine,
  // so this window is set long enough that the resize below always lands in it.
  const c = (m = await mountFake(Window, twenty(), { fitSettleMs: 800 }))
  const first = zoom(c)
  // The stage is still being laid out (Orca does it in steps): it ends up smaller than it first reported.
  c.dom.resize(700, 480)
  await until(() => zoom(c) !== first)
  const opened = zoom(c)
  assert.notEqual(opened, first, 'the fit follows the stage while it settles')
  press(c, c.root, '0')
  await until(() => zoom(c) === opened)
  assert.equal(zoom(c), opened, 'pressing Fit gives the zoom the first fit already had')
  // Once the stage has been still past its window, a resize keeps the zoom, as before.
  await c.settle(900)
  c.dom.resize(1400, 900)
  await c.settle(60)
  assert.equal(zoom(c), opened, 'a later resize does not refit')
})

// ---- Only the artboards near the screen run their page ----------------------------------------

/** 20 desktop artboards, 1440 × 900 each, ids b0 … b19. */
const twenty = (): Partial<FakeState> => ({
  artboards: Array.from({ length: 20 }, (_, i) => ({
    id: `b${i}`, title: `Board ${i}`, file: `b${i}.html`, width: 1440, height: 900, html: `<h1 data-dc-id="t${i}">Page ${i}</h1>`, error: null, version: `v${i}`, source: `s${i}`,
  })),
  comments: [],
})
const frames = (c: Mounted) => c.$$('.dc-board iframe').length
const alive = (c: Mounted, id: string) => !!c.$(`[data-board="${id}"] iframe`)
const idle = (c: Mounted, id: string) => !!c.$(`[data-board="${id}"] .dc-board-idle`)
const aliveIds = (c: Mounted) => c.$$('.dc-board').filter((b) => b.querySelector('iframe')).map((b) => b.dataset.board!)
const pan = (c: Mounted, deltaX: number, deltaY: number) =>
  c.$('.dc-viewport')!.dispatchEvent(new c.dom.win.WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true }) as unknown as Event)
/** At 100%, pans so the top-left of the board sits near the top-left of the screen. */
function panTo(c: Mounted, id: string) {
  const at = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(c.$('.dc-world')!.style.transform)!
  const wrap = c.$(`[data-board="${id}"]`)!
  pan(c, Number(at[1]) - (100 - parseFloat(wrap.style.left)), Number(at[2]) - (100 - parseFloat(wrap.style.top)))
}
/** Pretends this much time has passed for the canvas's clock while `run` goes. */
async function later<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const real = Date.now
  const start = real()
  Date.now = () => start + ms
  try {
    return await run()
  } finally {
    Date.now = real
  }
}

/** Has every page that is running report ready, again and again until no new one starts (the pages do not run here). */
async function loadAll(c: Mounted) {
  const told = new Set<string>()
  for (let round = 0; round < 12; round++) {
    const fresh = aliveIds(c).filter((id) => !told.has(id))
    if (!fresh.length) return
    for (const id of fresh) {
      told.add(id)
      fromPage(c, id, { type: 'ready', height: 900 })
    }
    await c.settle(20)
  }
}
/** Fit, then 100% and the camera at the top-left board, once the pages Fit had running have been let go. */
async function atTopLeft(c: Mounted) {
  await c.settle(100)
  await loadAll(c)
  press(c, c.root, '1')
  await c.settle(400)
  panTo(c, 'b0')
  await later(25_000, async () => {
    pan(c, 0, 0)
    await c.settle(100)
  })
  await loadAll(c)
}
test('a small design is drawn whole: every page runs and none is a placeholder', async () => {
  const c = await mount()
  await c.settle(100)
  assert.equal(frames(c), 2)
  assert.equal(c.$$('.dc-board-idle').length, 0)
})

test('at 100% only the pages near the screen run; the rest are empty sheets with their labels', async () => {
  const c = await mount(twenty())
  await atTopLeft(c)
  const running = frames(c)
  assert.ok(running > 0 && running < 20, `${running} of 20 pages running: ${aliveIds(c)}`)
  assert.equal(running + c.$$('.dc-board-idle').length, 20, 'every other board shows a sheet')
  assert.ok(alive(c, 'b0'))
  assert.ok(idle(c, 'b19'))
  assert.equal(c.$$('.dc-board-name').length, 20, 'every label stays')
  // The sheet has the board's size, like the frame it stands in for.
  const sheet = c.$('[data-board="b19"] .dc-board-idle') as HTMLElement
  assert.equal(sheet.style.width, '1440px')
  assert.equal(sheet.style.height, '900px')
})

test('panning brings the pages that come near the screen to life', async () => {
  const c = await mount(twenty())
  await atTopLeft(c)
  assert.ok(idle(c, 'b19'))
  panTo(c, 'b19')
  await c.settle(100)
  assert.ok(alive(c, 'b19'), `the last board runs once the view is down there: ${aliveIds(c)}`)
  assert.ok(frames(c) < 20)
})

test('a page far from the screen is dropped after a while, but not one with an open comment', async () => {
  const c = await mount(twenty())
  await atTopLeft(c)
  assert.ok(alive(c, 'b0') && alive(c, 'b1'))
  // A comment is being read on b0.
  press(c, c.root, 'c')
  fromPage(c, 'b0', { type: 'pick', picked, viewport, crumbs: ['body', 'h1'] })
  assert.ok(popoverNode(c))
  panTo(c, 'b19')
  await c.settle(100)
  assert.ok(alive(c, 'b0') && alive(c, 'b1'), 'still within the grace period')
  await later(25_000, async () => {
    pan(c, 0, 10)
    await c.settle(100)
  })
  assert.ok(idle(c, 'b1'), 'an unused far page is dropped')
  assert.ok(alive(c, 'b0'), 'the page with the open comment stays')
  assert.ok(alive(c, 'b19'))
})

test('a page being edited or holding the selection is not dropped either', async () => {
  const c = await mount(twenty())
  await atTopLeft(c)
  fromPage(c, 'b0', { type: 'editing', on: true })
  fromPage(c, 'b1', { type: 'selected' })
  panTo(c, 'b19')
  await c.settle(100)
  await later(25_000, async () => {
    pan(c, 0, 10)
    await c.settle(100)
  })
  assert.ok(alive(c, 'b0') && alive(c, 'b1'))
  assert.ok(idle(c, 'b2'), 'an untouched far page goes')
})

test('a page that comes back after being dropped runs again, once', async () => {
  const c = await mount(twenty())
  await atTopLeft(c)
  panTo(c, 'b19')
  await c.settle(100)
  await later(25_000, async () => {
    pan(c, 0, 10)
    await c.settle(100)
  })
  assert.ok(idle(c, 'b0'))
  panTo(c, 'b0')
  await c.settle(100)
  assert.ok(alive(c, 'b0'))
  assert.equal(c.$$('[data-board="b0"] iframe').length, 1)
  assert.equal(c.$$('[data-board="b0"] .dc-board-idle').length, 0)
})

test('a design of 6 boards or fewer starts every page at once', async () => {
  const c = await mount({ ...twenty(), artboards: twenty().artboards!.slice(0, 6) })
  await c.settle(100)
  assert.equal(frames(c), 6)
})

test('with every page on screen, as at Fit, they start 4 at a time, nearest the centre first', async () => {
  const c = await mount(twenty())
  await c.settle(100)
  assert.equal(zoom(c), '13%')
  const first = aliveIds(c)
  assert.equal(first.length, 4)
  assert.equal(c.$$('.dc-board-idle').length, 16, 'the others wait as sheets')
  // The centre of the view is the centre of the design: the four that started are nearer it than any that waits.
  const world = c.$('.dc-world')!.style.transform
  const at = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(world)!
  const centre = { x: (600 - Number(at[1])) / Number(at[3]), y: (400 - Number(at[2])) / Number(at[3]) }
  const away = (id: string) => {
    const w = c.$(`[data-board="${id}"]`)!
    return Math.hypot(parseFloat(w.style.left) + 720 - centre.x, parseFloat(w.style.top) + 450 - centre.y)
  }
  const farthest = Math.max(...first.map(away))
  const nearestWaiting = Math.min(...c.$$('.dc-board-idle').map((n) => away(n.parentElement!.dataset.board!)))
  assert.ok(farthest <= nearestWaiting, `started ${farthest.toFixed(0)} away, waiting ${nearestWaiting.toFixed(0)} away`)
  // Loaded pages make room: four more start.
  await loadAll(c)
  assert.equal(frames(c), 20, 'in the end every page runs')
})

test('a page that has not loaded after a short while no longer holds up the others', async () => {
  const c = await mount(twenty())
  await c.settle(100)
  assert.equal(frames(c), 4)
  // None of the four ever says ready.
  await later(3_000, async () => {
    pan(c, 0, 0)
    await c.settle(100)
  })
  assert.equal(frames(c), 8, 'the next four started')
})

test('a page that loads makes room for the next one at once', async () => {
  const c = await mount(twenty())
  await c.settle(100)
  const [one] = aliveIds(c)
  fromPage(c, one!, { type: 'ready', height: 900 })
  await c.settle(50)
  assert.equal(frames(c), 5)
})

test('the queue follows the view: panning to a corner starts the pages nearest it first', async () => {
  const c = await mount(twenty())
  await c.settle(100)
  press(c, c.root, '1')
  await c.settle(100)
  await later(3_000, async () => {
    panTo(c, 'b19')
    await c.settle(100)
  })
  assert.ok(alive(c, 'b19'), `b19 is next in line once the view is there: ${aliveIds(c)}`)
})

test('a board the person works in jumps the queue', async () => {
  const c = await mount({ ...twenty(), comments: [makeComment(1, 'pending', 'Tighten this', 'b19')] })
  await c.settle(100)
  assert.ok(idle(c, 'b19'), 'b19 waits its turn')
  click(c.$$('.dc-item')[0]!)
  await c.settle(400)
  assert.ok(popoverNode(c))
  assert.ok(alive(c, 'b19'), 'the board with the open comment started at once')
})

test('S3: the design picker draws each thumbnail without running it, and an artboard may not open browser dialogs', async () => {
  const c = await mount({ designs: [{ slug: 'landing', title: 'Landing page', kind: 'prototype' as const, artboards: 2, openComments: 0, error: null }] })
  const calm = { state: 'all', reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null }
  c.fake.api.homeDesigns = async () => ({ label: 'tea-shop · main', designs: [{ ws: 'w', workspaceName: 'main', project: 'tea-shop', slug: 'landing', title: 'Landing page', kind: 'prototype', artboards: 2, openComments: 0, updatedAt: Date.now(), error: null, state: calm }] as never })
  c.fake.api.cover = async () => ({ text: '<html><head></head><body><script>alert(1)</script><h1>Cover</h1></body></html>', width: 800 })
  click(c.$('.dc-picker')!)
  await c.settle(20)
  intersectAll()
  await c.settle(20)
  const frame = c.$('.dc-menu-thumb iframe')
  assert.ok(frame, 'the thumbnail is drawn')
  assert.equal(frame.getAttribute('sandbox'), '', 'an empty sandbox: nothing in the page runs')
  const doc = frame.getAttribute('srcdoc') ?? ''
  assert.ok(doc.includes(PREVIEW_CSP) && !doc.includes('design-canvas/1'), 'the preview policy and no canvas runtime')
  press(c, c.$('.dc-menu')!, 'Escape')
  // The artboards themselves run their scripts, but alert and confirm can't interrupt the editor.
  const board = c.$('[data-board="home"] iframe')!
  assert.equal(board.getAttribute('sandbox'), 'allow-scripts')
})

test('S4 (c): an export refused for a page too big to list its files says so, and what to do', async () => {
  const c = await mount()
  c.fake.api.exportDesign = async () => {
    throw new Error('[page_source_too_big] a.html is over 8 MB of HTML')
  }
  click(c.byName('More'))
  click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.trim() === 'Export')!)
  await c.settle(40)
  assert.equal(c.$('.dc-toast')!.textContent!.trim(), "Couldn't export. a.html is over 8 MB of HTML, so the files it uses can't be listed. Ask the agent to make it smaller, or split it into more artboards.")
})

// T25: an Enter or Escape that ends an IME composition belongs to the input method, and a request sent from
// the canvas is not sent twice while the first one is still on its way.
test('T25: the Enter that confirms an IME candidate does not rename the design', async () => {
  const c = await mount()
  click(c.byName('More'))
  click(c.$$('.dc-popup .dc-menu-pick')[0]!)
  await c.settle(20)
  const field = c.$('.dc-menu-field') as HTMLInputElement
  typeInto(c, field, 'Tea shop')
  press(c, field, 'Enter', { isComposing: true })
  assert.equal(c.fake.called('renameDesign').length, 0, 'the composing Enter renames nothing')
  assert.ok(c.$('.dc-menu-field'), 'the field is still there to finish typing in')
  press(c, c.$('.dc-menu-field')!, 'Enter')
  await c.settle(20)
  assert.deepEqual(c.fake.called('renameDesign')[0]?.args, ['landing', 'Tea shop'])
})

test('T25: the Escape that cancels an IME candidate does not start discarding a comment draft', async () => {
  const c = await mount()
  pick(c)
  const area = popoverNode(c)!.querySelector('textarea')!
  typeInto(c, area, 'half a thought')
  press(c, area, 'Escape', { isComposing: true })
  assert.ok(popoverNode(c), 'the composing Escape keeps the popover')
  assert.notEqual(popoverNode(c)!.querySelector('.dc-hint')!.textContent, 'Press Esc again to discard', 'and does not count as the first press')
  press(c, area, 'Escape')
  assert.ok(popoverNode(c), 'the first real Escape only asks')
  assert.equal(popoverNode(c)!.querySelector('.dc-hint')!.textContent, 'Press Esc again to discard')
})

test('T25: Cmd+Enter that ends an IME composition does not start a design', async () => {
  const c = await mount()
  c.handle.startNew()
  await c.settle(20)
  const area = c.$('[data-testid="design-canvas-new"] textarea') as HTMLTextAreaElement
  typeInto(c, area, 'A tea shop')
  press(c, area, 'Enter', { metaKey: true, isComposing: true })
  await c.settle(20)
  assert.equal(c.fake.called('startDesign').length, 0)
  press(c, area, 'Enter', { metaKey: true })
  await c.settle(20)
  assert.equal(c.fake.called('startDesign').length, 1)
})

test('T25: a second click on Send tweaks while the first is on its way sends one request, even when the status redraws the footer', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  click(c.byName('Tweaks'))
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  const release = c.fake.hold('sendToAgent')
  click(c.byName('Send tweaks…'))
  await c.settle(20)
  // The agent starting to work redraws the footer, which used to make Send tweaks clickable again.
  c.handle.setAgentStatus('running', 'Claude')
  click(c.byName('Send tweaks…'))
  await c.settle(20)
  release()
  await c.settle(20)
  assert.equal(c.fake.called('sendToAgent').length, 1)
})

test('T25: a second click on Ask the agent for tweaks while the first is on its way sends one request', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  click(c.byName('Tweaks'))
  const release = c.fake.hold('sendToAgent')
  click(c.byName('Ask the agent for tweaks'))
  await c.settle(20)
  c.handle.setAgentStatus('running', 'Claude')
  click(c.byName('Ask the agent for tweaks'))
  await c.settle(20)
  release()
  await c.settle(20)
  assert.equal(c.fake.called('sendToAgent').length, 1)
})

test('T25: a second click on Ask the agent to fix it while the first is on its way sends one request', async () => {
  const c = await mount({ error: 'landing/design.json is not valid JSON: Expected property name' })
  const release = c.fake.hold('sendToAgent')
  click(c.byName('Ask the agent to fix it'))
  click(c.byName('Ask the agent to fix it'))
  await c.settle(20)
  release()
  await c.settle(20)
  assert.equal(c.fake.called('sendToAgent').length, 1)
})

test('T26: the Tweaks hint says what the Send tweaks button does', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  click(c.byName('Tweaks'))
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  const hint = c.$('.dc-tweak-foot .dc-hint')!.textContent!
  assert.ok(hint.includes('Send tweaks asks the agent'), hint)
  assert.ok(!hint.includes('Apply'), hint)
})

test('T26: with no agent running, the Send button names the default agent from the settings', async () => {
  // Kept in `m`, so the afterEach unmounts it even when an assertion fails.
  const c = (m = await mountFake(Window, { comments: [makeComment(1, 'pending', 'Bigger')] }, { defaultAgent: 'codex' }))
  await c.settle(20)
  assert.equal(sendButton(c).textContent!.trim(), 'Send 1 to Codex')
})

test('T26: the New design card names its kind "Agent decides", so the third choice says what it does', async () => {
  const c = await mount()
  c.handle.startNew()
  await c.settle(20)
  assert.deepEqual(c.$$('.dc-seg button').map((b) => b.textContent), ['Wireframe', 'High fidelity', 'Agent decides'])
})

// T28: accessibility, and the keys and wheel on other layouts and mice.
test('T28: the design picker is named with the design it shows', async () => {
  const c = await mount()
  assert.equal(c.$('[data-testid="design-canvas-picker"]')!.getAttribute('aria-label'), 'Design: Landing page')
})

test('T28: the comment popover is a labelled dialog', async () => {
  const c = await mount()
  const popover = pick(c)
  assert.equal(popover.getAttribute('role'), 'dialog')
  assert.equal(popover.getAttribute('aria-label'), 'Comment')
})

test('T28: a design thumbnail in the picker is a titled frame', async () => {
  const c = await mount({ designs: [{ slug: 'landing', title: 'Landing page', kind: 'prototype' as const, artboards: 2, openComments: 0, error: null }] })
  const calm = { state: 'all', reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null }
  c.fake.api.homeDesigns = async () => ({ label: 'tea-shop · main', designs: [{ ws: 'w', workspaceName: 'main', project: 'tea-shop', slug: 'landing', title: 'Landing page', kind: 'prototype', artboards: 2, openComments: 0, updatedAt: Date.now(), error: null, state: calm }] as never })
  c.fake.api.cover = async () => ({ text: '<h1>Cover</h1>', width: 800 })
  click(c.$('.dc-picker')!)
  await c.settle(20)
  intersectAll()
  await c.settle(20)
  assert.equal(c.$('.dc-menu-thumb iframe')?.getAttribute('title'), 'Preview of Landing page')
})

test('T28: Ctrl+wheel zooms by about a tenth for one notch, whatever the mouse reports for it', async () => {
  const c = await mount()
  await c.settle(100)
  press(c, c.root, '1')
  await c.settle(400)
  // happy-dom's WheelEvent takes no modifier keys or pointer position, so they are set on the event.
  const notch = (deltaY: number) => {
    const event = new c.dom.win.WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }) as unknown as Event
    Object.assign(event, { ctrlKey: true, clientX: 50, clientY: 50 })
    c.$('.dc-viewport')!.dispatchEvent(event)
  }
  // Windows reports a notch as 100 or 120 units; it used to zoom by 1.82 times.
  notch(-120)
  await c.settle(20)
  const zoomed = parseInt(zoom(c)!)
  assert.ok(zoomed > 105 && zoomed <= 115, `one notch in: ${zoomed}%`)
})

test('T28: the tool keys follow the key in the same place on a Greek or Cyrillic layout', async () => {
  const c = await mount()
  press(c, c.root, 'η', { code: 'KeyH' })
  assert.equal(c.root.dataset.mode, 'hand', 'H on a Greek layout is eta, and H still picks Hand')
  press(c, c.root, 'с', { code: 'KeyC' })
  assert.equal(c.root.dataset.mode, 'comment', 'C on a Cyrillic layout is es, and C still picks Comment')
  press(c, c.root, 'μ', { code: 'KeyV' })
  assert.equal(c.root.dataset.mode, 'move', 'V on a Greek layout is mu, and V still picks Move')
  press(c, c.root, 'ç', { code: 'KeyC', altKey: true })
  assert.equal(c.root.dataset.mode, 'move', 'Option+C types a c with a cedilla and picks no tool')
})

test('T28: a move and a tweak made just before the tab closes are written at once, not after their quiet time', async () => {
  const c = await mount({ comments: [], tweaks: TWEAKS })
  await c.settle(100)
  click(c.byName('Tweaks'))
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  c.dom.win.dispatchEvent(new c.dom.win.Event('pagehide'))
  await c.settle(20)
  assert.equal(c.fake.called('moveElement').length, 1, 'the move is written before its 250 ms quiet time ends')
  assert.deepEqual(c.fake.called('saveTweaks').map((call) => call.args), [['landing', { badge: false }]], 'and the tweak before its 400 ms')
})
