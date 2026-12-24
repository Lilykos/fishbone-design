// T11: ask for variants of an artboard, see which of a group it is, and keep one (with Undo).
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import type { ArtboardView } from '../shared/views.ts'
import { openSendSheet } from './send-sheet.ts'
import { cancelled } from './api.ts'
import { makeComment, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const click = (node: Element) => (node as HTMLElement).click()
const board = (id: string, title: string, group?: string): ArtboardView => ({
  id, title, file: `${id}.html`, width: 800, height: 600, html: `<h1>${title}</h1>`, error: null, version: `v-${id}`, source: `s-${id}`, ...(group ? { group } : {}),
})

/** Home with two variants (a group of three with Pricing), one comment on each of them, and one ungrouped artboard. */
async function mount(comments = [makeComment(1, 'pending', 'Bigger title', 'alt-a'), makeComment(2, 'sent', 'Warmer', 'alt-b'), makeComment(3, 'resolved', 'Typo', 'alt-b'), makeComment(4, 'pending', 'Keep', 'home')]): Promise<Mounted> {
  const c = (m = await mountFake(Window, {
    artboards: [board('home', 'Home', 'Landing'), board('alt-a', 'Home · Dense', 'Landing'), board('alt-b', 'Home · Calm', 'Landing'), board('pricing', 'Pricing')],
    comments,
  }))
  await c.settle(100)
  return c
}

const menuOf = (c: Mounted, id: string) => {
  click(c.$(`[data-board="${id}"] .dc-board-size`)!)
  return c.$$('.dc-popup .dc-menu-pick')
}
const entry = (c: Mounted, label: string) => c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === label)!
const sheetText = (c: Mounted) => c.$('.dc-sheet pre')!.textContent!

/** Routes the canvas's sends through the real send sheet, as main.ts does, keeping the text the sheet last showed. */
function withSheet(c: Mounted) {
  const sent: Array<{ text: string; kind: string }> = []
  c.fake.api.sendToAgent = async (request, onConfirm) => {
    let text = request.text
    const done = await openSendSheet({
      host: c.root,
      text,
      kind: request.kind,
      ...(request.facts ? { facts: request.facts } : {}),
      ...(request.variants ? { variants: request.variants, onText: (next: string) => void (text = next), showRequest: true } : {}),
      ...(onConfirm ? { onConfirm } : {}),
      rows: [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' }],
      preferred: null,
      onSend: async () => void sent.push({ text, kind: request.kind }),
      onLaunch: async () => {},
    })
    if (!done) throw cancelled()
  }
  return sent
}

test('an artboard\'s menu offers Ask for variants…, and Keep this one only when it shares its group', async () => {
  const c = await mount()
  const grouped = menuOf(c, 'alt-a').map((item) => item.textContent!.trim())
  assert.ok(grouped.includes('Ask for variants…'))
  assert.ok(grouped.includes('Keep this one'))
  assert.ok(grouped.indexOf('Ask for variants…') < grouped.indexOf('Keep this one'))
  press(c, c.$('.dc-popup')!, 'Escape')
  const alone = menuOf(c, 'pricing').map((item) => item.textContent!.trim())
  assert.ok(alone.includes('Ask for variants…'))
  assert.ok(!alone.includes('Keep this one'))
})

test('a group\'s artboards say where they stand ("1 of 3"); an artboard outside a group says nothing', async () => {
  const c = await mount()
  const mark = (id: string) => c.$(`[data-board="${id}"] .dc-variant-pos`) as HTMLElement
  assert.deepEqual(['home', 'alt-a', 'alt-b'].map((id) => mark(id).textContent), ['1 of 3', '2 of 3', '3 of 3'])
  assert.equal(mark('home').hidden, false)
  assert.equal((mark('pricing')).hidden, true)
})

test('Ask for variants… opens the sheet with the exact request; the choices rewrite it and what is sent is what it shows', async () => {
  const c = await mount()
  const sent = withSheet(c)
  menuOf(c, 'pricing')
  click(entry(c, 'Ask for variants…'))
  await c.settle(20)
  const sheet = c.$('.dc-sheet')!
  assert.equal(sheet.querySelector('h3')!.textContent, 'Ask for variants')
  assert.deepEqual(c.$$('.dc-sheet .dc-fact').map((f) => f.textContent), ['DesignLanding page', 'ArtboardPricing'])
  const radios = c.$$('.dc-sheet [role="radio"]')
  assert.deepEqual(radios.map((r) => [r.textContent, r.getAttribute('aria-checked')]), [['2 variants', 'true'], ['3 variants', 'false']])
  assert.match(sheetText(c), /add 2 variants of the artboard "Pricing"/)
  assert.ok((c.$('.dc-sheet details') as HTMLDetailsElement).open, 'the request is shown, not behind a click')
  click(radios[1]!)
  assert.match(sheetText(c), /add 3 variants/)
  assert.equal(radios[1]!.getAttribute('aria-checked'), 'true')
  const explore = c.$('.dc-sheet input[type="text"]') as HTMLInputElement
  assert.equal(c.$('.dc-sheet label[for="dc-variants-explore"]')!.textContent, 'What to explore (optional)')
  explore.value = 'a denser table'
  explore.dispatchEvent(new c.dom.win.Event('input', { bubbles: true }) as unknown as Event)
  assert.match(sheetText(c), /What to explore: a denser table/)
  click(c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Send')!)
  await c.settle(60)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.kind, 'variants')
  assert.match(sent[0]!.text, /add 3 variants of the artboard "Pricing"/)
  assert.match(sent[0]!.text, /What to explore: a denser table/)
  assert.match(c.$('.dc-toast')!.textContent!, /Asked for variants of Pricing/)
  // No comment is marked sent by a variants request.
  assert.equal(c.fake.called('markSent').length, 0)
})

test('the count choice works from the keyboard: arrows move between 2 and 3', async () => {
  const c = await mount()
  withSheet(c)
  menuOf(c, 'pricing')
  click(entry(c, 'Ask for variants…'))
  await c.settle(20)
  const group = c.$('.dc-sheet [role="radiogroup"]')!
  assert.equal(group.getAttribute('aria-label'), 'How many variants')
  const [two, three] = c.$$('.dc-sheet [role="radio"]') as HTMLElement[]
  assert.deepEqual([two!.tabIndex, three!.tabIndex], [0, -1])
  press(c, two!, 'ArrowRight')
  assert.equal(three!.getAttribute('aria-checked'), 'true')
  assert.match(sheetText(c), /add 3 variants/)
  press(c, three!, 'ArrowLeft')
  assert.equal(two!.getAttribute('aria-checked'), 'true')
})

test('cancelling the variants sheet sends nothing and says nothing', async () => {
  const c = await mount()
  const sent = withSheet(c)
  menuOf(c, 'pricing')
  click(entry(c, 'Ask for variants…'))
  await c.settle(20)
  click(c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Cancel')!)
  await c.settle(60)
  assert.equal(sent.length, 0)
  assert.equal(c.$('.dc-toast'), null)
  assert.equal(c.$('.dc-toast-error'), null)
})

test('Keep this one asks once, naming the artboards and comments that go; Cancel keeps everything', async () => {
  const c = await mount()
  menuOf(c, 'home')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  const dialog = c.$('.dc-keep')!
  assert.equal(dialog.getAttribute('role'), 'alertdialog')
  assert.equal(dialog.querySelector('h2')!.textContent, 'Keep Home and remove the rest of its group?')
  assert.equal(c.$('.dc-keep-body')!.textContent, 'This removes 2 other artboards: Home · Dense, Home · Calm.This also removes 3 comments.Right after, you can undo it.')
  click(c.$$('.dc-keep button').find((b) => b.textContent!.trim() === 'Cancel')!)
  await c.settle(150)
  assert.equal(c.fake.called('keepArtboard').length, 0)
  assert.equal(c.$('.dc-keep'), null)
})

test('the confirm counts every comment of the removed artboards, resolved ones included, and says so in the singular', async () => {
  const c = await mount()
  menuOf(c, 'alt-a')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  // alt-a's mates are Home (1 comment) and alt-b (2, one of them resolved): 3 comments.
  assert.match(c.$('.dc-keep-body')!.textContent!, /This also removes 3 comments/)
  unmount(m)
  const one = await mount([makeComment(1, 'pending', 'Only one', 'alt-b')])
  menuOf(one, 'home')
  click(entry(one, 'Keep this one'))
  await one.settle(20)
  assert.match(one.$('.dc-keep-body')!.textContent!, /This also removes 1 comment\./)
  unmount(m)
  const none = await mount([])
  menuOf(none, 'home')
  click(entry(none, 'Keep this one'))
  await none.settle(20)
  assert.match(none.$('.dc-keep-body')!.textContent!, /No comments are removed/)
})

test('Keep removes the others, shows the design as it is now, and an Undo toast puts everything back', async () => {
  const c = await mount()
  menuOf(c, 'home')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  click(c.$$('.dc-keep button').find((b) => b.textContent!.trim() === 'Keep this one')!)
  await c.settle(150)
  assert.deepEqual(c.fake.called('keepArtboard').map((call) => call.args), [['landing', 'home']])
  assert.deepEqual(c.$$('[data-board]').map((node) => node.dataset.board).sort(), ['home', 'pricing'])
  assert.equal((c.$('[data-board="home"] .dc-variant-pos') as HTMLElement).hidden, true, 'the last of its group is no longer one of a group')
  const toast = c.$('.dc-toast')!
  assert.match(toast.textContent!, /Kept Home\. Removed 2 artboards\./)
  assert.equal(toast.getAttribute('role'), 'status')
  const undo = [...toast.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Undo')!
  assert.ok(undo)
  click(undo)
  await c.settle(150)
  assert.deepEqual(c.fake.called('undoKeep').map((call) => call.args), [['landing', '20260101-000001']])
  assert.deepEqual(c.$$('[data-board]').map((node) => node.dataset.board).sort(), ['alt-a', 'alt-b', 'home', 'pricing'])
  assert.equal(c.fake.state.comments.length, 4)
  assert.match(c.$('.dc-toast')!.textContent!, /The artboards and their comments are back/)
})

test('a keep the worker refuses (the agent is working) is said plainly, and nothing changes on the canvas', async () => {
  const c = await mount()
  c.fake.failNext('keepArtboard', Object.assign(new Error('[agent_busy] An agent is working on this design right now. Try again once it has finished, or stop it first.'), { code: 'action_failed' }))
  menuOf(c, 'home')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  click(c.$$('.dc-keep button').find((b) => b.textContent!.trim() === 'Keep this one')!)
  await c.settle(150)
  assert.match(c.$('.dc-toast-error')!.textContent!, /An agent is working on this design right now/)
  assert.equal(c.$$('[data-board]').length, 4)
})

test('an Undo the worker refuses says why and leaves the design as it is', async () => {
  const c = await mount()
  menuOf(c, 'home')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  click(c.$$('.dc-keep button').find((b) => b.textContent!.trim() === 'Keep this one')!)
  await c.settle(150)
  c.fake.failNext('undoKeep', new Error('[agent_busy] An agent is working on this design right now.'))
  click([...c.$('.dc-toast')!.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Undo')!)
  await c.settle(150)
  assert.match(c.$('.dc-toast-error')!.textContent!, /Couldn't put the artboards back/)
  assert.equal(c.$$('[data-board]').length, 2)
})

test('review: Keep\'s Undo does nothing to the look at earlier pages, and says to go back to now', async () => {
  const c = (m = await mountFake(Window, {
    artboards: [board('home', 'Home', 'Landing'), board('alt-a', 'Home · Dense', 'Landing')],
    comments: [makeComment(1, 'sent', 'Warmer', 'home')],
    rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now() - 60_000, request: 'r1.md', comments: [makeComment(1, 'sent', 'Warmer', 'home')] }] },
    snapshots: [{ id: 's1', at: 1_700_000_000_000, kind: 'variants', label: 'Before variants', requests: ['r1.md'], pages: 1 }],
    before: {
      id: 's1', at: 1_700_000_000_000, label: 'Before variants',
      manifest: { version: 1, title: 'Landing page', kind: 'prototype', artboards: [{ id: 'home', title: 'Home', file: 'home.html', width: 800, height: 600 }] },
      artboards: [board('home', 'Home')], tweakValues: {},
    },
  }, { initialSide: true }))
  await c.settle(100)
  menuOf(c, 'home')
  click(entry(c, 'Keep this one'))
  await c.settle(20)
  click(c.$$('.dc-keep button').find((b) => b.textContent!.trim() === 'Keep this one')!)
  await c.settle(150)
  const undo = [...c.$('.dc-toast')!.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Undo')!
  click(c.$$('[data-snapshot]')[0]!)
  await c.settle(30)
  assert.ok(c.root.classList.contains('dc-looking'))
  click(undo)
  await c.settle(50)
  assert.equal(c.fake.called('undoKeep').length, 0)
  assert.match(c.$('.dc-toast-error')!.textContent!, /Go back to now first/)
  assert.ok(c.root.classList.contains('dc-looking'), 'still in the look')
})

test('review: near the 48 artboards a design holds, the sheet offers only the variants that fit, and with no room for 2 it says so', async () => {
  const many = (n: number) => [board('home', 'Home'), ...Array.from({ length: n - 1 }, (_, i) => board(`p-${i}`, `Page ${i}`))]
  const c = (m = await mountFake(Window, { artboards: many(46), comments: [] }))
  await c.settle(100)
  withSheet(c)
  menuOf(c, 'home')
  click(entry(c, 'Ask for variants…'))
  await c.settle(20)
  const [two, three] = c.$$('.dc-sheet [role="radio"]') as HTMLButtonElement[]
  assert.equal(three!.disabled, true, 'a 49th artboard would not validate')
  click(three!)
  press(c, two!, 'ArrowRight')
  assert.equal(two!.getAttribute('aria-checked'), 'true')
  assert.match(sheetText(c), /add 2 variants/)
  unmount(m)
  const full = (m = await mountFake(Window, { artboards: many(47), comments: [] }))
  await full.settle(100)
  const sent = withSheet(full)
  menuOf(full, 'home')
  click(entry(full, 'Ask for variants…'))
  await full.settle(20)
  assert.equal(full.$('.dc-sheet'), null)
  assert.match(full.$('.dc-toast-error')!.textContent!, /This design has 47 artboards, and a design holds 48 at most/)
  assert.equal(sent.length, 0)
})
