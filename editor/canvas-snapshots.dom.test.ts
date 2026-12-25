// T13: History's See before and Restore, the read-only look at the pages before a round, and Restore's one question.
// The real canvas over the fake API.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { t } from './i18n.ts'
import { makeComment, mountFake, type Mounted, press, TWEAKS, unmount } from './test-dom.ts'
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
  // The tag sits in the board's label, which keeps its size at any zoom, and names the page to a screen reader.
  const tag = (id: string) => c.$(`.dc-board[data-board="${id}"] .dc-board-label .dc-changed`) as HTMLElement
  assert.equal(tag('faq').textContent, t('lookBoardGone'))
  assert.equal(tag('faq').hidden, false)
  assert.equal(tag('faq').getAttribute('aria-label'), t('lookBoardGoneLabel', { title: 'FAQ' }))
  assert.equal(tag('pricing').textContent, t('lookBoardDiffers'))
  assert.equal(tag('pricing').hidden, false)
  assert.equal(tag('home').hidden, true)
  assert.match(bar(c).textContent!, new RegExp(t('lookDiffers_other', { count: '2' })))
  // Off: the Move and Comment tools, the send button and the tweaks.
  assert.equal(c.root.dataset.mode, 'hand', 'the tool is Hand, which only pans')
  assert.ok(!c.$('[data-tool="move"]')!.classList.contains('dc-on'))
  assert.equal((c.$('[data-tool="move"]') as HTMLButtonElement).disabled, true)
  assert.equal((c.$('[data-tool="comment"]') as HTMLButtonElement).disabled, true)
  assert.equal(c.$('[data-testid="design-canvas-send"]')!.closest('[inert]') !== null, true)
  assert.equal(c.$('[data-testid="design-canvas-tweaks"]')!.hasAttribute('inert'), true)
  // The Checks tab reads the pages as they are now and adds comments to them: it is off too, and comes back after.
  const checksTab = [...c.$$('.dc-tab')].find((n) => n.textContent!.startsWith(t('checks'))) as HTMLButtonElement
  assert.equal(checksTab.disabled, true)
  checksTab.click()
  assert.notEqual(checksTab.getAttribute('aria-selected'), 'true')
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
  assert.equal(([...c.$$('.dc-tab')].find((n) => n.textContent!.startsWith(t('checks'))) as HTMLButtonElement).disabled, false, 'the Checks tab is back')
  assert.deepEqual(c.$$('.dc-board').map((b) => b.dataset.board).sort(), ['home', 'pricing'])
  assert.equal(c.$$('.dc-board.dc-differs').length, 0)
  assert.ok(c.$$('.dc-board-label .dc-changed').every((n) => n.hidden || n.textContent === t('changedTag')))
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
  assert.equal(c.$$('.dc-board.dc-differs').length, 0)
  assert.ok(c.$$('.dc-board-label .dc-changed').every((n) => n.hidden || n.textContent === t('changedTag')))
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
  await c.settle(80)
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
  assert.equal(c.$$('.dc-snap-ask').length, 1, 'asked once, in the bar, not again in the round')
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

test('T13 review: the look has no width handle, the artboard menu offers only Export PNG, and no width or Undo is written', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  for (const handle of c.$$('.dc-board-resize')) assert.equal(handle.hidden, true, 'the width handles are off')
  // A width keyed on a handle that still had the focus is not saved into the design either.
  const handle = c.$('[data-board="home"] .dc-board-resize')!
  handle.dispatchEvent(new c.dom.win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }) as unknown as Event)
  handle.dispatchEvent(new c.dom.win.FocusEvent('blur') as unknown as Event)
  await c.settle(30)
  c.$('[data-board="home"] .dc-board-label')!.dispatchEvent(new c.dom.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }) as unknown as Event)
  const items = c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
  assert.deepEqual(items, [t('exportPng')])
  press(c, c.root, 'z', { metaKey: true })
  press(c, c.root, 'z', { metaKey: true, shiftKey: true })
  await c.settle(30)
  for (const name of ['resizeArtboard', 'moveElement', 'editText', 'moveArtboard']) assert.equal(c.fake.called(name).length, 0, name)
  // Back to now: the handles and the whole menu return.
  press(c, c.root, 'Escape')
  press(c, c.root, 'Escape')
  await c.settle(30)
  assert.equal(c.$('[data-board="home"] .dc-board-resize')!.hidden, false)
})

test('T13 review: leaving Preview in the look ends in Hand, not stuck in Preview', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(30)
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'preview')
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'hand', 'Preview goes back to Move, which the look makes Hand')
  assert.equal(c.$('[data-tool="hand"]')!.getAttribute('aria-pressed'), 'true')
  assert.equal(c.$('[data-tool="move"]')!.getAttribute('aria-pressed'), 'false')
})

test('T13 review: pages that differ only in their tweak values are named in the bar', async () => {
  const sameSources: SnapshotView = {
    ...before,
    manifest: { ...before.manifest, artboards: before.manifest.artboards.slice(0, 2) },
    artboards: [page('home', 'Home', '<h1>Welcome</h1>', 's-home'), page('pricing', 'Pricing', '<h1>Pricing</h1>', 's-pricing')],
    tweakValues: {},
  }
  const declared: SnapshotView = { ...sameSources, manifest: { ...sameSources.manifest, tweaks: TWEAKS } }
  const c = await mount({ before: declared, tweakValues: { accent: '#123456' } })
  seeBefore(c).click()
  await c.settle(30)
  assert.equal(c.$$('.dc-board.dc-differs').length, 0)
  assert.match(bar(c).querySelector('.dc-look-note')!.textContent!, new RegExp(t('lookOnlyTweaks')))
  unmount(m)
  // The same values: nothing differs.
  const d = await mount({ before: declared })
  seeBefore(d).click()
  await d.settle(30)
  assert.match(bar(d).querySelector('.dc-look-note')!.textContent!, new RegExp(t('lookSame')))
})

test('T13 review: the pages a restore replaced have their own History row, with See before and Restore', async () => {
  const restoredAt = new Date(2026, 0, 2, 14, 2).getTime()
  const c = await mount({ snapshots: [info('s2', [], { kind: 'restore', label: 'Before restoring', at: restoredAt }), info('s1', ['r1.md'])] })
  const card = c.$('[data-restored="s2"]')!
  assert.ok(card, 'a row of its own')
  const time = new Date(restoredAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  assert.match(card.querySelector('.dc-side-section')!.textContent!, new RegExp(t('beforeRestoring', { time })))
  const [see, restore] = [...card.querySelectorAll('.dc-snap button')] as HTMLButtonElement[]
  assert.equal(see!.getAttribute('aria-label'), t('restoringSeeBeforeLabel', { time }))
  assert.equal(restore!.getAttribute('aria-label'), t('restoringRestoreLabel', { time }))
  see!.click()
  await c.settle(30)
  assert.equal(bar(c).querySelector('.dc-look-title')!.textContent, t('lookBeforeRestoring', { time }))
  ;(c.byName(t('lookRestore'))).click()
  await c.settle()
  assert.equal(bar(c).querySelector('.dc-snap-ask')!.textContent, t('restoringAsk', { time }))
  ;(bar(c).querySelector('[data-testid="design-canvas-restore-confirm"]') as HTMLButtonElement).click()
  await c.settle(80)
  assert.deepEqual(c.fake.called('restoreSnapshot').map((call) => call.args), [['landing', 's2']])
  assert.match(c.$('.dc-toast')!.textContent!, new RegExp(t('restoringDone', { time })))
})

test('T11, T12 review: the look offers no Build this design…, in More or in the design menu', async () => {
  const c = await mount()
  const moreItems = () => {
    c.byName(t('more')).click()
    const items = c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
    c.byName(t('more')).click()
    return items
  }
  assert.ok(moreItems().includes(t('buildDesign')), 'offered while the pages are as they are now')
  seeBefore(c).click()
  await c.settle(30)
  assert.ok(!moreItems().includes(t('buildDesign')), 'the look shows a snapshot, which is not what would be built')
  assert.equal(c.fake.called('sendToAgent').length, 0)
})

test('T18: a page whose text is the same but which uses a kept file that differs is marked, and one with no such file is not', async () => {
  // Home and Pricing both have the text they have now (s-home, s-pricing); only Pricing used a stylesheet that differs from now.
  const same = { ...before, artboards: before.artboards.map((a) => (a.id === 'pricing' ? { ...a, source: 's-pricing' } : a)), filesDiffer: ['pricing'] }
  const c = await mount({ before: same })
  seeBefore(c).click()
  await c.settle(30)
  assert.deepEqual(c.$$('.dc-board.dc-differs').map((b) => b.dataset.board).sort(), ['faq', 'pricing'])
  assert.equal((c.$('.dc-board[data-board="pricing"] .dc-board-label .dc-changed') as HTMLElement).hidden, false)
  assert.equal((c.$('.dc-board[data-board="home"] .dc-board-label .dc-changed') as HTMLElement).hidden, true)
  // Without the worker's flag the same pages would not be marked: the text is all the canvas compares.
  const plain = await (async () => {
    unmount(m)
    return mount({ before: { ...same, filesDiffer: undefined } })
  })()
  seeBefore(plain).click()
  await plain.settle(30)
  assert.deepEqual(plain.$$('.dc-board.dc-differs').map((b) => b.dataset.board), ['faq'])
})

test('T18: the bar and the Restore question say which files were too large to keep and stay as they are now', async () => {
  const c = await mount({ snapshots: [info('s1', ['r1.md'], { skipped: ['media/hero.mp4'] })] })
  seeBefore(c).click()
  await c.settle(20)
  const note = t('lookSkipped_one', { count: '1', names: 'media/hero.mp4' })
  assert.match(note, /1 file was too large to keep and stays as it is now: media\/hero\.mp4/)
  assert.ok(bar(c).textContent!.includes(note), bar(c).textContent!)
  ;(bar(c).querySelector('button.dc-primary') as HTMLButtonElement).click()
  await c.settle()
  const ask = bar(c).querySelector('.dc-snap-ask')!
  assert.ok(ask.textContent!.startsWith(t('restoreAsk', { n: '1' })), ask.textContent!)
  assert.ok(ask.textContent!.includes(note), ask.textContent!)
})

test('T18: a snapshot that left out nothing says nothing about files', async () => {
  const c = await mount()
  seeBefore(c).click()
  await c.settle(20)
  assert.ok(!bar(c).textContent!.includes('too large'))
})

/** The snapshot as it was before two variants were added: the same Home and Pricing as now, and nothing else. */
const beforeVariants: SnapshotView = {
  ...before,
  manifest: { ...before.manifest, artboards: before.manifest.artboards.filter((a) => a.id !== 'faq') },
  artboards: before.artboards.filter((a) => a.id !== 'faq').map((a) => (a.id === 'pricing' ? { ...a, source: 's-pricing' } : a)),
}
const withVariants = (count: number) => ({
  artboards: [
    { id: 'home', title: 'Home', file: 'home.html', width: 800, height: 600, html: '<h1>Welcome</h1>', error: null, version: 'v-home', source: 's-home' },
    { id: 'pricing', title: 'Pricing', file: 'pricing.html', width: 800, height: 600, html: '<h1>Pricing</h1>', error: null, version: 'v-pricing', source: 's-pricing' },
    ...Array.from({ length: count }, (_, n) => ({ id: `variant-${n}`, title: `Variant ${n}`, file: `variant-${n}.html`, width: 800, height: 600, html: '<h1>V</h1>', error: null, version: `v-${n}`, source: `s-${n}` })),
  ],
})

test('T18 review: artboards added since the snapshot are counted in the bar, which never says nothing differs then', async () => {
  const c = await mount({ before: beforeVariants, ...withVariants(2), snapshots: [info('s1', ['r1.md'], { artboards: ['home', 'pricing'] })] })
  seeBefore(c).click()
  await c.settle(30)
  const text = bar(c).textContent!
  assert.ok(text.includes(t('lookAdded_other', { count: '2' })), text)
  assert.ok(!text.includes(t('lookSame')), text)
  assert.deepEqual(c.$$('.dc-board.dc-differs').map((b) => b.dataset.board), [])
  // With pages that differ too, both are said.
  unmount(m)
  const d = await mount({ ...withVariants(1), snapshots: [info('s1', ['r1.md'])] })
  seeBefore(d).click()
  await d.settle(30)
  assert.ok(bar(d).textContent!.includes(`${t('lookDiffers_other', { count: '2' })}, ${t('lookAdded_one', { count: '1' })}`), bar(d).textContent!)
})

test('T18 review: the Restore question says the artboards added since leave the canvas, in the bar and from History', async () => {
  const c = await mount({ before: beforeVariants, ...withVariants(2), snapshots: [info('s1', ['r1.md'], { artboards: ['home', 'pricing'] })] })
  // From History, without looking: the listing's artboard ids are compared with the design now.
  restoreButton(c).click()
  await c.settle()
  const words = t('restoreAdded_other', { count: '2' })
  assert.match(words, /leave the canvas; their pages stay in the design's folder, and Undo brings them back/)
  assert.ok(c.$('.dc-snap-ask')!.textContent!.includes(words), c.$('.dc-snap-ask')!.textContent!)
  ;(c.$$('.dc-snap button').find((b) => b.textContent === t('cancel')) as HTMLButtonElement).click()
  await c.settle()
  seeBefore(c).click()
  await c.settle(30)
  ;(bar(c).querySelector('button.dc-primary') as HTMLButtonElement).click()
  await c.settle()
  const ask = bar(c).querySelector('.dc-snap-ask')!.textContent!
  assert.ok(ask.startsWith(t('restoreAsk', { n: '1' })), ask)
  assert.ok(ask.includes(words), ask)
  // A snapshot that has every artboard the design has now says nothing about it.
  unmount(m)
  const d = await mount({ before: beforeVariants, snapshots: [info('s1', ['r1.md'], { artboards: ['home', 'pricing'] })] })
  restoreButton(d).click()
  await d.settle()
  assert.ok(!d.$('.dc-snap-ask')!.textContent!.includes('leave'), d.$('.dc-snap-ask')!.textContent!)
})
