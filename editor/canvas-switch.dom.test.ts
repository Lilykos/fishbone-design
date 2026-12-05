// C1: work started on one design stays with that design when the person switches to another.
// Both designs here are copies: the same board ids, the same HTML and the same source hashes, so a
// write sent with the wrong slug would land. The fake API can hold a call to answer it late.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { cancelled, createApi } from './api.ts'
import { openSendSheet } from './send-sheet.ts'
import type { DesignView } from '../shared/views.ts'
import { fromPage, makeComment, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const designs = [
  { slug: 'landing', title: 'Landing page', kind: 'prototype' as const, artboards: 2, openComments: 2, error: null },
  { slug: 'other', title: 'Other', kind: 'prototype' as const, artboards: 2, openComments: 1, error: null },
]

/** Mounts the canvas on `landing`, with `other` a copy of it that has its own comments and tweak values. */
async function mountTwo(other: Partial<DesignView> = {}): Promise<Mounted> {
  const c = (m = await mountFake(Window, { designs }))
  const base = c.fake.api.getDesign
  c.fake.api.getDesign = async (slug) => {
    const view = await base(slug)
    if (slug !== 'other') return view
    return { ...view, slug, comments: [{ ...makeComment(9, 'pending', 'Other comment'), id: 'c-other9' }], tweakValues: { radius: 20 }, ...other }
  }
  return c
}

const slugsOf = (c: Mounted, name: string) => c.fake.called(name).map((call) => call.args[0])
const undoKey = (c: Mounted) => press(c, c.root, 'z', { metaKey: true })

test('C1: a move made in one design is written to that design when another is opened within the quiet time', async () => {
  const c = await mountTwo()
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  c.handle.select('other')
  await c.settle(400)
  assert.deepEqual(c.fake.called('moveElement').map((call) => call.args), [['landing', 'home', 'title', { translate: '10px 20px' }, 's-home']])
})

test('C1: a move whose write answers after the switch neither reaches nor reloads the new design', async () => {
  const c = await mountTwo()
  const release = c.fake.hold('moveElement')
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  await c.settle(300)
  c.handle.select('other')
  await c.settle(20)
  c.fake.failNext('moveElement', new Error('home.html changed on disk'))
  release()
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'moveElement'), ['landing'])
  assert.deepEqual(slugsOf(c, 'getDesign'), ['landing', 'other'], 'the failure reloads nothing: landing is no longer shown')
})

test('C1: Undo after switching designs does not replay the first design\'s edit on the second, and comes back with it', async () => {
  const c = await mountTwo()
  const target = { dcId: 'title', path: [], index: 0 }
  fromPage(c, 'home', { type: 'text-edited', target, before: 'Welcome', after: 'Hello' })
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'editText'), ['landing'])
  c.handle.select('other')
  await c.settle(20)
  undoKey(c)
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'editText'), ['landing'], 'nothing to undo on other')
  c.handle.select('landing')
  await c.settle(20)
  undoKey(c)
  await c.settle(20)
  assert.deepEqual(c.fake.called('editText').map((call) => call.args.slice(0, 5)), [
    ['landing', 'home', target, 'Welcome', 'Hello'],
    ['landing', 'home', target, 'Hello', 'Welcome'],
  ])
})

test('C1: a move still waiting to be written when the design changes goes into that design\'s Undo, not the new one\'s', async () => {
  const c = await mountTwo()
  const release = c.fake.hold('moveElement')
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  c.handle.select('other')
  await c.settle(20)
  release()
  await c.settle(20)
  undoKey(c)
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'moveElement'), ['landing'], 'Undo on other has nothing of landing\'s')
})

test('C1: an artboard dragged just before the switch is undone only in its own design', async () => {
  const c = await mountTwo()
  const release = c.fake.hold('moveArtboard')
  const label = c.$('[data-board="home"] .dc-board-label') ?? c.$('[data-board="home"] .dc-board-name')!
  const fire = (type: string, x: number) => label.dispatchEvent(new c.dom.win.PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 10, pointerId: 1 }) as unknown as Event)
  label.setPointerCapture = () => {}
  fire('pointerdown', 10)
  fire('pointermove', 80)
  fire('pointerup', 80)
  assert.deepEqual(slugsOf(c, 'moveArtboard'), ['landing'])
  c.handle.select('other')
  await c.settle(20)
  release()
  await c.settle(20)
  undoKey(c)
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'moveArtboard'), ['landing'])
})

test('C1: a tweak changed just before the switch is saved to its own design with its own values', async () => {
  const c = await mountTwo()
  c.byName('Tweaks').click()
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  c.handle.select('other')
  await c.settle(500)
  assert.deepEqual(c.fake.called('saveTweaks').map((call) => call.args), [['landing', { badge: false }]])
})

test('C1: a tweak save still in flight for the old design does not keep the new design\'s saved values off screen', async () => {
  const c = await mountTwo()
  const release = c.fake.hold('saveTweaks')
  c.byName('Tweaks').click()
  const toggle = c.$$('.dc-tweak')[2]!.querySelector('input[type="checkbox"]') as HTMLInputElement
  toggle.checked = false
  toggle.dispatchEvent(new c.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  c.handle.select('other')
  await c.settle(20)
  const range = c.$$('.dc-tweak')[1]!.querySelector('input[type="range"]') as HTMLInputElement
  assert.equal(range.value, '20', 'other shows its own radius while landing\'s save waits')
  release()
  await c.settle(20)
  assert.deepEqual(c.fake.called('saveTweaks').map((call) => call.args), [['landing', { badge: false }]])
})

test('C1: a send that is delivered after the switch marks the first design\'s comments sent, not the second\'s', async () => {
  const c = await mountTwo()
  let deliver!: () => void
  c.fake.api.sendToAgent = async ({ text, kind, summary }, onConfirm) => {
    const sent = await openSendSheet({
      host: c.root, text, kind, ...(onConfirm ? { onConfirm } : {}), ...(summary ? { summary } : {}),
      rows: [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' }],
      preferred: null, onSend: () => new Promise<void>((resolve) => (deliver = resolve)), onLaunch: async () => {},
    })
    if (!sent) throw cancelled()
  }
  ;(c.$('[data-testid="design-canvas-send"]') as HTMLButtonElement).click()
  await c.settle()
  c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Send')!.click()
  await c.settle()
  c.handle.select('other')
  await c.settle(20)
  deliver()
  await c.settle(20)
  assert.deepEqual(c.fake.called('markSent').map((call) => call.args), [['landing', ['c-test1']]])
  const sections = c.$$('.dc-side-section').map((s) => s.textContent)
  assert.deepEqual(sections, ['Not sent yet1'], 'other\'s own comment is still unsent and nothing of landing\'s shows')
})

test('C1: a comment added just before the switch is not listed on the new design', async () => {
  const c = await mountTwo()
  const release = c.fake.hold('addComment')
  press(c, c.root, 'c')
  fromPage(c, 'home', { type: 'pick', picked: { dcId: 'title', path: 'body > h1', tag: 'h1', text: 'Welcome', html: '<h1>Welcome</h1>', rect: { x: 0, y: 0, width: 10, height: 10 } }, viewport: { x: 0, y: 0, width: 10, height: 10 }, crumbs: ['body', 'h1'] })
  const area = c.$('[data-testid="design-canvas-popover"] textarea') as HTMLTextAreaElement
  area.value = 'Bigger'
  area.dispatchEvent(new c.dom.win.Event('input', { bubbles: true }) as unknown as Event)
  area.dispatchEvent(new c.dom.win.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }) as unknown as Event)
  await c.settle()
  c.handle.select('other')
  await c.settle(20)
  release()
  await c.settle(20)
  assert.deepEqual(slugsOf(c, 'addComment'), ['landing'])
  assert.deepEqual(c.$$('.dc-item .dc-item-body').map((n) => n.textContent), ['Other comment'])
})

test('N1: Send on one design while the agent list is still loading delivers that design, to its chosen agent, after another is opened', async () => {
  const c = await mountTwo()
  // The real send API (editor/api.ts), as main.ts builds it: the shown design is whatever the canvas last reported.
  const sent: Array<Record<string, unknown>> = []
  // While held, every agent-list request waits until released.
  let held: Array<() => void> | null = null
  const rows = [
    { terminalId: 't1', title: 'Claude', agent: 'claude' as const, state: 'waiting' as const, sessionId: 's1' },
    { terminalId: 't2', title: 'Reviewer', agent: 'claude' as const, state: 'working' as const, sessionId: 's2' },
  ]
  const asked: Array<string | null | undefined> = []
  const real = createApi('w1', async (name, input) => {
    if (name === 'dc.send') return void sent.push(input as Record<string, unknown>)
    throw new Error(`unexpected ${name}`)
  }, {
    agents: async (slug) => {
      asked.push(slug)
      if (held) await new Promise<void>((resolve) => held!.push(resolve))
      return { rows, preferred: null }
    },
  })
  c.fake.api.sendToAgent = real.sendToAgent
  c.fake.api.sendAgents = real.sendAgents
  // Pick the second agent beside Send.
  ;(c.$('[data-testid="design-canvas-send-menu"]') as HTMLButtonElement).click()
  await c.settle(20)
  ;(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.includes('#t2')) as HTMLButtonElement).click()
  // From here the agent list waits: Send is pressed on landing, then other is opened.
  held = []
  const before = asked.length
  ;(c.$('[data-testid="design-canvas-send"]') as HTMLButtonElement).click()
  await c.settle()
  assert.equal(asked[before], 'landing', 'Send asks for the agents of the design it sends')
  c.handle.select('other')
  await c.settle(20)
  const waiting = held
  held = null
  for (const release of waiting) release()
  await c.settle(20)
  assert.equal(sent.length, 1, 'one request went out')
  assert.equal(sent[0]!.slug, 'landing', 'the worker is told the design the comments belong to')
  assert.equal(sent[0]!.kind, 'comments')
  assert.equal(sent[0]!.terminalId, 't2', 'to the agent picked on landing')
  assert.match(String(sent[0]!.text), /landing/)
  assert.deepEqual(c.fake.called('markSent').map((call) => call.args), [['landing', ['c-test1']]])
})
