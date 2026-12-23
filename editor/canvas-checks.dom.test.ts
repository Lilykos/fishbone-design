// T14: the Checks tab in the real canvas over a fake API (happy-dom). The pages do not run here: what a page reports is posted by hand.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const click = (node: Element) => (node as HTMLElement).click()
const picked = (path: string, text: string) => ({ path, tag: 'p', text, html: `<p>${text}</p>`, rect: { x: 20, y: 400, width: 200, height: 20 } })
const contrast = { kind: 'contrast', text: 'Sign up', ratio: 2.93, needed: 4.5, picked: picked('body > p:nth-of-type(1)', 'Sign up') }
const noAlt = { kind: 'no-alt', what: 'image', name: 'hero.png', picked: { ...picked('body > img:nth-of-type(1)', ''), tag: 'img' } }
const wide = { kind: 'overflow-x', over: 156, page: 1180, view: 800, label: 'Pricing table', picked: picked('body > table:nth-of-type(1)', 'Pricing table') }

type Post = { type: string; [key: string]: unknown }

/** Mounts, records what the canvas posts to each page, and opens the Checks tab. */
async function open(): Promise<{ c: Mounted; posts: Record<string, Post[]> }> {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  const posts: Record<string, Post[]> = { home: [], pricing: [] }
  for (const id of ['home', 'pricing']) {
    const frame = c.$(`[data-board="${id}"] iframe`) as HTMLIFrameElement
    ;(frame.contentWindow as unknown as { postMessage: (message: Post) => void }).postMessage = (message) => void posts[id]!.push(message)
  }
  click(c.byName('Checks'))
  return { c, posts }
}
const ready = (c: Mounted, id: string) => fromPage(c, id, { type: 'ready', height: 600 })
const status = (c: Mounted) => c.$('.dc-checks-status')!.textContent
const rows = (c: Mounted) => c.$$('.dc-check-item .dc-item-text').map((node) => node.textContent)

test('T14: Checks is the third tab; opening it asks each running page for its checks and says so while they run', async () => {
  const { c, posts } = await open()
  assert.equal(c.$('#dc-pane-checks')!.hidden, false)
  assert.equal(c.byName('Checks').getAttribute('aria-selected'), 'true')
  assert.equal(status(c), 'Checking page 1 of 2…')
  assert.equal(posts.home!.some((p) => p.type === 'checks-run'), false, 'a page that has not started is not asked yet')
  ready(c, 'home')
  assert.equal(posts.home!.filter((p) => p.type === 'checks-run').length, 1, 'a page that is up and loaded is asked once')
  ready(c, 'pricing')
  assert.equal(posts.pricing!.filter((p) => p.type === 'checks-run').length, 1)
  fromPage(c, 'home', { type: 'loaded' })
  assert.equal(posts.home!.filter((p) => p.type === 'checks-run').length, 1, 'not asked again while it is being asked')
})

test('T14: with nothing found it says so in one line, and the tab has no count', async () => {
  const { c } = await open()
  ready(c, 'home')
  ready(c, 'pricing')
  fromPage(c, 'home', { type: 'checks', findings: [] })
  assert.equal(status(c)!.startsWith('Checking page 2 of 2'), true, 'still waiting for the other page')
  fromPage(c, 'pricing', { type: 'checks', findings: [] })
  assert.equal(status(c), 'Nothing found: the text is readable, the images have descriptions and nothing runs off the side.')
  assert.deepEqual(rows(c), [])
  assert.equal(c.$('.dc-pane-bar button'), null, 'no Add all with nothing to add')
  assert.equal(c.byName('Checks').textContent, 'Checks')
})

test('T14: findings are one sentence with the numbers, grouped by artboard, with a count on the tab', async () => {
  const { c } = await open()
  ready(c, 'home')
  ready(c, 'pricing')
  fromPage(c, 'home', { type: 'checks', findings: [contrast, noAlt] })
  fromPage(c, 'pricing', { type: 'checks', findings: [wide] })
  assert.equal(c.byName('Checks').textContent, 'Checks3')
  assert.equal(status(c), '3 things to look at')
  assert.deepEqual(c.$$('.dc-check-group .dc-side-section').map((node) => node.textContent), ['Home2', 'Pricing1'])
  assert.deepEqual(rows(c), [
    "'Sign up' has a contrast of 2.9 to 1 with its background; 4.5 to 1 is the least for text this size.",
    "The image 'hero.png' has no description, so a screen reader skips it. Give it alt text, or an empty alt if it is only decoration.",
    "'Pricing table' sticks out 156 px past the right edge, so the page is 1180 px wide in an artboard 800 px wide and scrolls sideways.",
  ])
})

test('T14: what a page says is shown as text, never as markup', async () => {
  const { c } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [{ ...contrast, text: '<img src=x onerror=alert(1)>' }] })
  assert.equal(c.$$('.dc-check-item img').length, 0)
  assert.ok(rows(c)[0]!.startsWith("'<img src=x onerror=alert(1)>' has"))
})

test('T14: a report that does not fit the schema is ignored', async () => {
  const { c } = await open()
  ready(c, 'home')
  const bad: Array<Record<string, unknown>> = [
    { type: 'checks', findings: [{ ...contrast, ratio: 'x' }] },
    { type: 'checks', findings: [{ ...contrast, needed: 7 }] },
    { type: 'checks', findings: [{ ...contrast, ratio: 300 }] },
    { type: 'checks', findings: [{ ...contrast, text: 'a'.repeat(500) }] },
    { type: 'checks', findings: [{ kind: 'something-else', picked: contrast.picked }] },
    { type: 'checks', findings: Array.from({ length: 51 }, () => contrast) },
    { type: 'checks', findings: [{ ...noAlt, name: 'two\nlines' }] },
    { type: 'checks', findings: [{ ...wide, over: -5 }] },
    { type: 'checks', findings: 'many' },
  ]
  for (const report of bad) fromPage(c, 'home', report)
  assert.deepEqual(rows(c), [])
  assert.equal(c.byName('Checks').textContent, 'Checks')
  assert.equal(status(c)!.startsWith('Checking'), true, 'the page is still waited for')
  // An answer nobody asked for counts for nothing either: this page was never asked.
  fromPage(c, 'pricing', { type: 'checks', findings: [contrast] })
  assert.deepEqual(rows(c), [])
})

test('T14: clicking a finding outlines the element on its page', async () => {
  const { c, posts } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [{ ...contrast, picked: { ...contrast.picked, dcId: 'signup' } }] })
  click(c.$('.dc-check-item .dc-item-hit')!)
  await c.settle(400)
  const shown = posts.home!.filter((p) => p.type === 'checks-show')
  assert.equal(shown.length, 1)
  assert.deepEqual([shown[0]!.path, shown[0]!.dcId], ['body > p:nth-of-type(1)', 'signup'])
  assert.equal(c.$('.dc-check-item .dc-item-hit')!.getAttribute('aria-label')!.startsWith('Show on the artboard: '), true, 'the control names what it does')
})

test('T14: Add as comment makes one comment through the comment path and the row says Added', async () => {
  const { c } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [contrast, noAlt] })
  const add = c.$$('.dc-check-actions button')[0] as HTMLButtonElement
  assert.equal(add.textContent, 'Add as comment')
  assert.equal(add.getAttribute('aria-label')!.startsWith('Add as comment: '), true)
  click(add)
  click(add)
  await c.settle(50)
  const calls = c.fake.called('addComment')
  assert.equal(calls.length, 1, 'a second press adds nothing')
  assert.equal(calls[0]!.args[1], "'Sign up' has a contrast of 2.9 to 1 with its background; 4.5 to 1 is the least for text this size.")
  assert.deepEqual(
    [(calls[0]!.args[2] as { artboardId: string; path: string }).artboardId, (calls[0]!.args[2] as { path: string }).path],
    ['home', 'body > p:nth-of-type(1)'],
  )
  assert.deepEqual(c.$$('.dc-check-actions').map((node) => node.textContent), ['Added', 'Add as comment'])
  assert.equal(c.fake.state.comments.at(-1)!.status, 'pending', 'it waits to be sent like any comment')
  assert.equal(c.byName('Review').textContent, 'Review3', 'it is a comment in Review now')
  assert.equal(c.byName('Checks').textContent, 'Checks1', 'the count is what is left to deal with, and the tab stays on Checks')
  assert.equal(status(c)!.endsWith('1 thing to look at'), true, 'it says what is left')
  assert.equal(c.byName('Checks').getAttribute('aria-selected'), 'true')
})

test('T14: Add all as comments says how many first, and adds the rest in one go', async () => {
  const { c } = await open()
  ready(c, 'home')
  ready(c, 'pricing')
  fromPage(c, 'home', { type: 'checks', findings: [contrast, noAlt] })
  fromPage(c, 'pricing', { type: 'checks', findings: [wide] })
  click(c.$$('.dc-check-actions button')[0]!)
  await c.settle(50)
  click(c.byName('Add all as comments'))
  assert.equal(c.fake.called('addComment').length, 1, 'asking adds nothing')
  assert.equal(c.$('.dc-checks-sure-text')!.textContent, 'Add 2 findings as comments? They wait under Review until you send them.')
  assert.equal(c.dom.document.activeElement, c.byName('Add 2 comments'), 'the confirmation takes the focus, so the keyboard can answer it')
  click(c.byName('Add 2 comments'))
  await c.settle(100)
  assert.equal(c.fake.called('addComment').length, 3)
  assert.deepEqual(c.$$('.dc-check-actions').map((node) => node.textContent), ['Added', 'Added', 'Added'])
  assert.equal(c.$('.dc-checks-sure'), null)
  assert.equal(
    [...c.$$('.dc-pane-bar button')].some((b) => b.textContent === 'Add all as comments'),
    false,
    'nothing is left to add',
  )
})

test('T14: Cancel on the Add all question adds nothing and gives the focus back', async () => {
  const { c } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [contrast, noAlt] })
  click(c.byName('Add all as comments'))
  click(c.byName('Cancel'))
  assert.equal(c.fake.called('addComment').length, 0)
  assert.equal(c.$('.dc-checks-sure'), null)
  assert.equal(c.dom.document.activeElement, c.byName('Add all as comments'))
})

test('T14: a finding already a comment says Added, and one whose comment was deleted can be added again', async () => {
  const { c } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [contrast] })
  click(c.$$('.dc-check-actions button')[0]!)
  await c.settle(50)
  assert.deepEqual(c.$$('.dc-check-actions').map((node) => node.textContent), ['Added'])
  c.fake.state.comments = c.fake.state.comments.filter((comment) => !comment.body.startsWith("'Sign up'"))
  c.fake.state.version += 1
  c.handle.refresh(['landing'], true)
  await c.settle(200)
  assert.deepEqual(c.$$('.dc-check-actions').map((node) => node.textContent), ['Add as comment'])
})

test('T14: a page that changes is checked again quietly, and its old findings stay until the new ones come', async () => {
  const { c, posts } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [contrast] })
  ready(c, 'pricing')
  fromPage(c, 'pricing', { type: 'checks', findings: [] })
  c.fake.state.artboards = c.fake.state.artboards.map((artboard) => (artboard.id === 'home' ? { ...artboard, html: '<h1>Changed</h1>', version: 'v-home-2' } : artboard))
  c.fake.state.version += 1
  c.handle.refresh(['landing'], true)
  await c.settle(400)
  // The page reloaded: a new frame runs the new page.
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: Post) => void }).postMessage = (message) => void posts.home!.push(message)
  const before = posts.home!.filter((p) => p.type === 'checks-run').length
  ready(c, 'home')
  assert.equal(posts.home!.filter((p) => p.type === 'checks-run').length, before + 1, 'asked again')
  assert.equal(rows(c).length, 1, 'the old finding is still listed meanwhile')
  assert.equal(status(c), '1 thing to look at', 'and nothing says the checks are running')
  fromPage(c, 'home', { type: 'checks', findings: [] })
  assert.deepEqual(rows(c), [])
})

test('T14: the Checks tab works from the keyboard and names its controls', async () => {
  const { c } = await open()
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [contrast] })
  const pane = c.$('#dc-pane-checks')!
  assert.equal(pane.getAttribute('role'), 'tabpanel')
  assert.equal(pane.getAttribute('aria-labelledby'), c.byName('Checks').id)
  assert.equal(c.$('.dc-checks-status')!.getAttribute('role'), 'status')
  for (const control of [...pane.querySelectorAll('button')]) {
    assert.ok((control.getAttribute('aria-label') ?? control.textContent ?? '').trim() !== '', 'every button has a name')
    assert.equal((control as HTMLButtonElement).tabIndex >= 0, true, 'and takes the keyboard')
  }
  const tab = c.byName('Checks')
  tab.focus()
  press(c, tab, 'Home')
  assert.equal(c.byName('Review').getAttribute('aria-selected'), 'true')
})

/** Runs `body` with the canvas's 10 s wait for a page's answer cut to a moment. */
async function quickAnswerWait(body: () => Promise<void>): Promise<void> {
  const real = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => real(fn, ms === 10_000 ? 10 : ms, ...rest)) as typeof setTimeout
  try {
    await body()
  } finally {
    globalThis.setTimeout = real
  }
}

test('T14: a page that does not answer is said to be unchecked, never counted as fine, and can be checked again', async () => {
  await quickAnswerWait(async () => {
    const { c, posts } = await open()
    ready(c, 'home')
    ready(c, 'pricing')
    fromPage(c, 'pricing', { type: 'checks', findings: [] })
    await c.settle(60)
    assert.equal(status(c), '1 page could not be checked', 'not "Nothing found"')
    const group = c.$$('.dc-check-group').find((node) => node.textContent!.startsWith('Home'))!
    assert.ok(group, 'the page that did not answer has its own group')
    assert.ok(group.textContent!.includes('could not be checked'))
    const again = c.byName('Check Home again')
    assert.equal(again.textContent, 'Check again')
    // An answer that comes after the wait no longer counts: the canvas stopped asking.
    fromPage(c, 'home', { type: 'checks', findings: [] })
    assert.equal(status(c), '1 page could not be checked')
    click(again)
    await c.settle(60)
    const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
    ;(frame.contentWindow as unknown as { postMessage: (message: Post) => void }).postMessage = (message) => void posts.home!.push(message)
    const before = posts.home!.filter((p) => p.type === 'checks-run').length
    ready(c, 'home')
    assert.equal(posts.home!.filter((p) => p.type === 'checks-run').length, before + 1, 'the page is loaded again and asked again')
    assert.equal(status(c)!.startsWith('Checking page 2 of 2'), true)
    fromPage(c, 'home', { type: 'checks', findings: [contrast] })
    assert.equal(status(c), '1 thing to look at')
    assert.equal(c.$('.dc-check-unknown'), null)
  })
})

test('T14: a page whose checks went wrong is unchecked, and one too large to check in full says so', async () => {
  const { c } = await open()
  ready(c, 'home')
  ready(c, 'pricing')
  fromPage(c, 'home', { type: 'checks', findings: [contrast], failed: true })
  fromPage(c, 'pricing', { type: 'checks', findings: [], partial: true })
  assert.deepEqual(rows(c), [], 'what a broken check sent is not listed')
  assert.equal(status(c), '1 page could not be checked')
  assert.ok(c.$$('.dc-check-unknown-text').map((node) => node.textContent).join(' ').includes('Only part of this page could be checked'))
  click(c.byName('Check Home again'))
  await c.settle(60)
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: Post) => void }).postMessage = () => undefined
  ready(c, 'home')
  fromPage(c, 'home', { type: 'checks', findings: [] })
  assert.equal(status(c), 'Nothing found in the part that could be checked.', 'not the all-clear while a page was only partly checked')
})

test('T14: once every finding is a comment the tab has no count and says so', async () => {
  const { c } = await open()
  ready(c, 'home')
  ready(c, 'pricing')
  fromPage(c, 'home', { type: 'checks', findings: [contrast] })
  fromPage(c, 'pricing', { type: 'checks', findings: [] })
  assert.equal(c.byName('Checks').textContent, 'Checks1')
  click(c.$$('.dc-check-actions button')[0]!)
  await c.settle(50)
  assert.equal(c.byName('Checks').textContent, 'Checks')
  assert.equal(status(c), 'Everything found is added as a comment')
})
