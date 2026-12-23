// T13: History's See before and Restore, the read-only look at the pages before a round, and Restore's one question.
// The real canvas over the fake API.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { t } from './i18n.ts'
import { makeComment, mountFake, type Mounted, press, unmount } from './test-dom.ts'
import type { SnapshotView } from '../shared/protocol.ts'
import type { SnapshotInfo } from '../shared/snapshots.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const info = (id: string, requests: string[], extra: Partial<SnapshotInfo> = {}): SnapshotInfo => ({ id, at: 1_700_000_000_000, kind: 'comments', label: 'Before 1 comment', requests, pages: 2, ...extra })

const page = (id: string, title: string, html: string, source: string) => ({ id, title, file: `${id}.html`, width: 800, height: 600, html, error: null, version: `old-${id}`, source })

/** The design as it was: Home is as now (same source), Pricing differs, and Faq is a page the design no longer has. */
const before: SnapshotView = {
  id: 's1',
  at: 1_700_000_000_000,
  label: 'Before 1 comment',
  manifest: {
    version: 1,
    title: 'Landing page',
    kind: 'prototype',
    artboards: [
      { id: 'home', title: 'Home', file: 'home.html', width: 800, height: 600 },
      { id: 'pricing', title: 'Pricing', file: 'pricing.html', width: 800, height: 600 },
      { id: 'faq', title: 'FAQ', file: 'faq.html', width: 800, height: 600 },
    ],
  },
  artboards: [
    page('home', 'Home', '<h1 data-dc-id="title">Welcome</h1><button>Start</button>', 's-home'),
    page('pricing', 'Pricing', '<h1>Old pricing</h1>', 'older'),
    page('faq', 'FAQ', '<h1>FAQ</h1>', 'faq-source'),
  ],
  tweakValues: {},
}

const twoDesigns = [
  { slug: 'landing', title: 'Landing page', kind: 'prototype' as const, artboards: 2, openComments: 1, error: null },
  { slug: 'other', title: 'Other', kind: 'prototype' as const, artboards: 2, openComments: 0, error: null },
]

async function mount(extra: Parameters<typeof mountFake>[1] = {}): Promise<Mounted> {
  const sent = makeComment(2, 'sent', 'Use the brand color')
  const c = (m = await mountFake(Window, {
    comments: [sent, makeComment(4, 'pending', 'A draft')],
    rounds: { notSent: [], rounds: [{ n: 1, sentAt: Date.now() - 60_000, request: 'r1.md', comments: [sent] }, { n: 2, sentAt: Date.now() - 30_000, request: 'r2.md', comments: [] }] },
    snapshots: [info('s1', ['r1.md'])],
    before,
    designs: twoDesigns,
    ...extra,
  }, { initialSide: true }))
  await c.settle(20)
  return c
}

const seeBefore = (c: Mounted) => c.$$('[data-snapshot]')[0] as HTMLButtonElement
const restoreButton = (c: Mounted) => c.$$('.dc-snap button').find((b) => b.textContent === t('snapshotRestore')) as HTMLButtonElement
const bar = (c: Mounted) => c.$('.dc-look') as HTMLElement

test('T13: a round that has a snapshot shows See before and Restore; a round without one shows neither', async () => {
  const c = await mount()
  const rows = c.$$('.dc-snap')
  assert.equal(rows.length, 1, 'only round 1 has a snapshot')
  const labels = [...rows[0]!.querySelectorAll('button')].map((b) => b.textContent)
  assert.deepEqual(labels, [t('snapshotSeeBefore'), t('snapshotRestore')])
  // Each says which round it is for, to a screen reader.
  assert.equal(seeBefore(c).getAttribute('aria-label'), t('snapshotSeeBeforeLabel', { n: '1' }))
  assert.equal(restoreButton(c).getAttribute('aria-label'), t('snapshotRestoreLabel', { n: '1' }))
  assert.equal(rows[0]!.getAttribute('role'), 'group')
  assert.ok(bar(c).hidden, 'no look yet')
})

test('T13: no snapshots on an older worker: History is as it was', async () => {
  const c = await mount({ snapshots: undefined, before: undefined })
  assert.equal(c.$$('.dc-snap').length, 0)
})

test('T13: See before shows the bar, marks the pages that differ, and turns off commenting, moving, tweaks and sending', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  assert.equal(c.fake.called('lookBefore').length, 1)
  assert.equal(bar(c).hidden, false)
  assert.ok(c.root.classList.contains('dc-looking'))
  assert.equal(bar(c).querySelector('.dc-look-title')!.textContent, t('lookBefore', { n: '1' }))
  assert.equal(bar(c).getAttribute('aria-label'), t('lookBefore', { n: '1' }))
  const buttons = [...bar(c).querySelectorAll('button')].map((b) => b.textContent)
  assert.deepEqual(buttons, [t('lookBackToNow'), t('lookRestore')])
  // Pricing differs from now, FAQ is not in the design now, Home is as it is.
  const marked = c.$$('.dc-board.dc-differs').map((b) => b.dataset.board)
  assert.deepEqual(marked.sort(), ['faq', 'pricing'])
  assert.equal(c.$('.dc-board[data-board="faq"] .dc-board-differs')!.textContent, t('lookBoardGone'))
  assert.equal(c.$('.dc-board[data-board="pricing"] .dc-board-differs')!.textContent, t('lookBoardDiffers'))
  assert.equal(c.$('.dc-board[data-board="home"] .dc-board-differs'), null)
  assert.match(bar(c).textContent!, new RegExp(t('lookDiffers_other', { count: '2' })))
  // Off: the Move and Comment tools, the send button and the tweaks.
  assert.equal(c.root.dataset.mode, 'hand', 'the tool is Hand, which only pans')
  assert.ok(!c.$('[data-tool="move"]')!.classList.contains('dc-on'))
  assert.equal((c.$('[data-tool="move"]') as HTMLButtonElement).disabled, true)
  assert.equal((c.$('[data-tool="comment"]') as HTMLButtonElement).disabled, true)
  assert.equal(c.$('[data-testid="design-canvas-send"]')!.closest('[inert]') !== null, true)
  assert.equal(c.$('[data-testid="design-canvas-tweaks"]')!.hasAttribute('inert'), true)
  assert.equal((c.$('[data-testid="design-canvas-send"]') as HTMLButtonElement).disabled, true)
  // The comments in the thread cannot be changed; History's own buttons stay live.
  assert.ok(c.$$('.dc-item').every((n) => n.hasAttribute('inert')))
  assert.equal(seeBefore(c).closest('[inert]'), null)
  assert.equal(c.$$('.dc-pin').length, 0)
})

test('T13: the keys for Move and Comment do nothing in the look, and nothing is written', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  press(c, c.root, 'c')
  press(c, c.root, 'v')
  assert.notEqual(c.root.dataset.mode, 'comment')
  assert.notEqual(c.root.dataset.mode, 'move')
  press(c, c.root, 'c')
  await c.settle()
  assert.equal(c.$('[data-testid="design-canvas-popover"]'), null)
  for (const name of ['addComment', 'moveElement', 'editText', 'saveTweaks', 'moveArtboard', 'sendToAgent']) assert.equal(c.fake.called(name).length, 0, name)
})

test('T13: Back to now, Escape and switching design leave the look, and the pages as they are now return', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  ;(c.byName(t('lookBackToNow'))).click()
  await c.settle(30)
  assert.equal(bar(c).hidden, true)
  assert.equal(c.root.classList.contains('dc-looking'), false)
  assert.equal((c.$('[data-tool="move"]') as HTMLButtonElement).disabled, false)
  assert.deepEqual(c.$$('.dc-board').map((b) => b.dataset.board).sort(), ['home', 'pricing'])
  assert.equal(c.$$('.dc-board-differs').length, 0)
  assert.equal(c.root.dataset.mode, 'move', 'the tool in use before comes back')
  assert.ok(document.activeElement === seeBefore(c), 'focus goes back to the button that started it')

  seeBefore(c).click()
  await c.settle(30)
  press(c, c.root, 'Escape')
  await c.settle(30)
  assert.equal(bar(c).hidden, true)
  assert.deepEqual(c.$$('.dc-board').map((b) => b.dataset.board).sort(), ['home', 'pricing'])

  seeBefore(c).click()
  await c.settle(30)
  assert.equal(bar(c).hidden, false)
  c.handle.select('other')
  await c.settle(40)
  assert.equal(bar(c).hidden, true, 'switching design leaves the look')
  assert.equal(c.root.classList.contains('dc-looking'), false)
  assert.equal(c.$$('.dc-board-differs').length, 0)
})

test('T13: the poll and a reload during the look do not replace what is shown; leaving shows what they read', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  c.fake.state.version++
  c.fake.state.comments = []
  c.handle.refresh(['landing'], true)
  await c.settle(30)
  assert.deepEqual(c.$$('.dc-board').map((b) => b.dataset.board).sort(), ['faq', 'home', 'pricing'], 'still the earlier pages')
  assert.equal(bar(c).hidden, false)
  press(c, c.root, 'Escape')
  await c.settle(30)
  assert.deepEqual(c.$$('.dc-board').map((b) => b.dataset.board).sort(), ['home', 'pricing'])
})

test('T13: Restore asks once, with the one question and two answers, before it asks the worker for anything', async () => {
  const c = await mount()
  restoreButton(c).click()
  await c.settle()
  assert.equal(c.fake.called('restoreSnapshot').length, 0)
  const ask = c.$('.dc-snap.dc-asking')!
  assert.equal(ask.querySelector('.dc-snap-ask')!.textContent, t('restoreAsk', { n: '1' }))
  assert.deepEqual([...ask.querySelectorAll('button')].map((b) => b.textContent), [t('restoreAskYes'), t('cancel')])
  assert.ok(document.activeElement === ask.querySelector('button'), 'focus goes to the answer')
  // Cancel: nothing was asked, and the buttons are back.
  ;(ask.querySelectorAll('button')[1] as HTMLButtonElement).click()
  await c.settle()
  assert.equal(c.fake.called('restoreSnapshot').length, 0)
  assert.equal(c.$$('.dc-snap.dc-asking').length, 0)
  assert.ok(document.activeElement === seeBefore(c), 'focus goes back to See before')
  // Escape cancels too.
  restoreButton(c).click()
  await c.settle()
  press(c, c.root, 'Escape')
  await c.settle()
  assert.equal(c.$$('.dc-snap.dc-asking').length, 0)
  assert.equal(c.fake.called('restoreSnapshot').length, 0)
  // Yes: one restore, and a toast that says so with a way to undo.
  restoreButton(c).click()
  await c.settle()
  ;(c.$('[data-testid="design-canvas-restore-confirm"]') as HTMLButtonElement).click()
  await c.settle(40)
  assert.deepEqual(c.fake.called('restoreSnapshot').map((call) => call.args), [['landing', 's1']])
  const toast = c.$('.dc-toast')!
  assert.match(toast.textContent!, new RegExp(t('restored', { n: '1' })))
  const undo = [...toast.querySelectorAll('button')].find((b) => b.textContent === t('restoredUndo')) as HTMLButtonElement
  undo.click()
  await c.settle(40)
  assert.deepEqual(c.fake.called('restoreSnapshot').map((call) => call.args), [['landing', 's1'], ['landing', 'before-restoring']])
})

test('T13: Restore these pages in the bar asks the same question, and a restore leaves the look', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  ;(c.byName(t('lookRestore'))).click()
  await c.settle()
  assert.equal(bar(c).querySelector('.dc-snap-ask')!.textContent, t('restoreAsk', { n: '1' }))
  assert.equal(c.fake.called('restoreSnapshot').length, 0)
  ;(bar(c).querySelector('[data-testid="design-canvas-restore-confirm"]') as HTMLButtonElement).click()
  await c.settle(40)
  assert.equal(c.fake.called('restoreSnapshot').length, 1)
  assert.equal(bar(c).hidden, true, 'the restored pages are the pages now')
  assert.equal(c.root.classList.contains('dc-looking'), false)
})

test('T13: a restore the worker refuses (an agent is working) says why and changes nothing on the canvas', async () => {
  const c = await mount()
  c.fake.failNext('restoreSnapshot', Object.assign(new Error('An agent is working on this design right now. Restore once it has finished, or stop it first.'), { code: 'conflict' }))
  restoreButton(c).click()
  await c.settle()
  ;(c.$('[data-testid="design-canvas-restore-confirm"]') as HTMLButtonElement).click()
  await c.settle(40)
  assert.match(c.$('.dc-toast')!.textContent!, /working on this design/)
  assert.equal(c.$$('.dc-snap.dc-asking').length, 0)
  assert.equal(c.$$('.dc-snap button').length, 2, 'the two buttons are back')
})

test('T13: a request that went out without a snapshot tells the person', async () => {
  const c = await mount()
  c.fake.api.onNoSnapshot?.()
  await c.settle(60)
  assert.equal(c.$('.dc-toast')!.textContent, t('noSnapshot'))
})
