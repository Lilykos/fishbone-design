// What the agent's status shows: the headline, the Working card (the checklist while it draws), the Needs you callout
// (a review, comments to send, an answer it needs). One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import type { Banner, DrawingProgress } from '../shared/protocol.ts'
import { calm, design, loadHome, stateOf, statusFor, type Home } from './test-home.ts'

const designs = () => [
  design('pricing', 'Pricing page', 0, stateOf({ resolved: 2 })),
  design('onboarding', 'Onboarding flow', 3, stateOf({ unsent: 3 })),
  design('checkout', 'Checkout flow'),
  design('verbatim', 'Verbatim · Identity directions'),
]
let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: designs(), focused: 'w1' }))
/** The card about the agent (Working, or the answer it needs), when there is one. */
const banner = (home: Home) => home.$('.bannerhost .card')
/** A node's classes, without the entrance's while it plays. */
const kind = (node: Element) => [...node.classList].filter((name) => name !== 'enter').join(' ')
const review: Banner = { kind: 'review', tone: 'needs', text: 'Claude revised Pricing page and resolved 2 of your comments.', short: '1 to review', slug: 'pricing', round: 2 }
const agent = (state: 'working' | 'done', since: number) => ({ state, agent: 'claude', name: 'Claude', terminalId: 'term-1', since })
// Elements are compared with === and a plain message: assert.equal on two happy-dom elements walks their whole window to print a failure, and the test file never finishes.
const same = (actual: unknown, expected: unknown, message: string) => assert.ok(actual === expected, message)
const button = (home: Home, text: string) => home.$$('.bannerhost button, .callout button').find((b) => b.textContent!.trim() === text) as HTMLButtonElement | undefined
const headline = (home: Home) => [home.$('.headline .hl-pill')!.textContent, home.$('.headline .hl-rest')?.textContent ?? '']
const needsRows = (home: Home) => home.$$('section[aria-label="Needs you"] .design')
const drawing = (over: Partial<DrawingProgress> = {}): DrawingProgress => ({
  slug: 'checkout',
  title: 'Checkout flow',
  mode: 'creating',
  artboards: [
    { id: 'a', title: 'Cart summary', state: 'done', width: 1440, height: 900 },
    { id: 'b', title: 'Shipping address', state: 'done', width: 390, height: 844 },
    { id: 'c', title: 'Payment details', state: 'active', width: 1440, height: 900 },
    { id: 'd', title: 'Confirmation', state: 'pending', width: 1440, height: null },
  ],
  position: 3,
  total: 4,
  comments: null,
  ...over,
})

test('nothing happening: no card, and the headline says what waits and what the agent did', async () => {
  const home = await panel()
  assert.ok(!banner(home), 'no card for an agent that is idle')
  assert.ok(!home.$('.facts'), 'the line of facts is the headline now')
  assert.deepEqual(headline(home), ['1 design waiting for your review', '3 comments to send'])
})

test('after a review: the design is a row in Needs you with the sentence, Review changes and Later', async () => {
  const home = await panel()
  const since = Date.now() - 4 * 60_000
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', since), banner: review }))
  assert.ok(!banner(home), 'a review is not a card of its own')
  const [pricing] = needsRows(home)
  assert.equal(pricing!.querySelector('.t')!.textContent, 'Pricing page')
  assert.equal(pricing!.querySelector('.s')!.textContent, '2 comments resolved.')
  assert.deepEqual([...pricing!.querySelectorAll('.acts button')].map((b) => b.textContent), ['Review changes', 'Later'])
  button(home, 'Review changes')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'pricing' })
})

test('Later puts the reviews off until the next change, and remembers it', async () => {
  const home = await panel()
  button(home, 'Later')!.click()
  assert.deepEqual(needsRows(home).map((row) => row.querySelector('.t')!.textContent), ['Onboarding flow'], 'comments to send stay')
  assert.equal(home.$('section[aria-label="Designs"] .design.mini .pill')!.textContent, 'To review', 'and the design still says so in the list')
  assert.deepEqual(Object.keys(home.state.storage.get('home:later') as object), ['w1'])
  // The same sentence stays put off, however often it is pushed again.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 5 * 60_000), banner: review }))
  assert.equal(needsRows(home).length, 1)
  // A new change brings it back.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: { ...review, text: 'Claude revised Pricing page.', round: 3 } }))
  assert.equal(needsRows(home).length, 2)
})

test('with nothing waiting, the headline says when the agent finished, or that none is running', async () => {
  const home = await panel()
  const quiet = home.state.designs.map((d) => ({ ...d, state: calm() }))
  await home.pushStatus(statusFor('w1', quiet, { agent: agent('done', Date.now() - 4 * 60_000) }))
  assert.deepEqual(headline(home), ['4 designs', 'Claude finished 4m ago'])
  const none = { state: 'none' as const, agent: null, name: '', terminalId: null, since: null }
  await home.pushStatus(statusFor('w1', quiet, { agent: none }))
  assert.deepEqual(headline(home), ['4 designs', 'no agent running'])
  await home.pushStatus(statusFor('w1', quiet))
  assert.deepEqual(headline(home), ['4 designs', 'Claude idle'])
  // Put back what the other tests expect.
  await home.pushStatus(statusFor('w1', designs(), { agent: agent('done', Date.now() - 5 * 60_000), banner: { ...review, text: 'Claude revised Pricing page.', round: 3 } }))
})

test('while the agent draws, the Working card is the checklist of artboards, with Watch on canvas and no Stop unless Orca can stop it', async () => {
  const home = await panel()
  const checkout = design('checkout', 'Checkout flow', 0, stateOf({}, true))
  home.state.designs = [home.state.designs[0]!, home.state.designs[1]!, checkout, home.state.designs[3]!]
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing(), banner: live }))
  const card = banner(home)!
  assert.equal(kind(card), 'card working')
  assert.equal(card.querySelector('.st h2')!.textContent, 'Working')
  assert.equal(card.querySelector('.st .push')!.textContent, 'Claude')
  assert.deepEqual(headline(home), ['Claude is drawing, 3 of 4', '3 designs ready'])
  assert.equal(card.querySelector('.say')!.textContent, 'Drawing Checkout flow, a new high-fidelity design.')
  assert.deepEqual([...card.querySelectorAll('.tile')].map((tile) => [tile.querySelector('.fb-label')!.textContent, tile.querySelector('.v')!.textContent]), [['Artboards', '3 of 4'], ['Started', '2m ago']])
  const bar = card.querySelector('.bar')!
  assert.equal(bar.getAttribute('role'), 'progressbar')
  assert.equal(bar.getAttribute('aria-label'), '3 of 4 artboards drawn')
  assert.deepEqual([...bar.children].map((segment) => segment.className), ['done', 'done', 'work', ''])
  assert.deepEqual([...card.querySelectorAll('.tl li')].map((li) => [li.querySelector('.t')!.textContent, li.className]), [
    ['Cart summary', 'done'],
    ['Shipping address', 'done'],
    ['Payment details', 'active'],
    ['Confirmation', ''],
  ])
  assert.equal(card.querySelector('.tl li.done')!.getAttribute('aria-label'), 'Cart summary, done')
  assert.equal(card.querySelector('.tl li.active .when')!.textContent, 'being drawn')
  assert.equal(button(home, 'Stop'), undefined, 'no Stop when the worker did not say it can')
  button(home, 'Watch on canvas')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'checkout' })
})

test('the design being drawn shows its state on its row in Designs, and there is no Working section of rows', async () => {
  const home = await panel()
  const row = home.$$('section[aria-label="Designs"] .design.mini').find((r) => r.querySelector('.t')!.textContent === 'Checkout flow')!
  assert.equal(row.querySelector('.pill')!.textContent, 'Drawing 3 of 4')
  assert.equal(row.dataset.mark, 'working')
  assert.equal(home.$$('section[aria-label="Working"] .design').length, 0)
})

test('a revision says how many of the comments are done, in the card, the headline and the row', async () => {
  const home = await panel()
  const revising: Banner = { kind: 'revising', tone: 'live', text: 'Claude is revising Checkout flow', short: 'Claude revising', slug: 'checkout', round: null }
  const progress = drawing({ mode: 'revising', artboards: drawing().artboards.map((b, at) => ({ ...b, state: at === 0 ? 'done' : 'pending' })), position: 1, comments: { done: 1, total: 3 } })
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 30_000), drawing: progress, banner: revising }))
  assert.deepEqual(headline(home), ['Claude is revising, 1 of 3 comments', '3 designs ready'])
  assert.deepEqual([...banner(home)!.querySelectorAll('.tile')].map((tile) => [tile.querySelector('.fb-label')!.textContent, tile.querySelector('.v')!.textContent]), [['Comments', '1 of 3'], ['Started', 'just now']])
  assert.equal(banner(home)!.querySelector('.bar')!.getAttribute('aria-label'), '1 of 3 comments done')
  assert.equal(banner(home)!.querySelector('.say')!.textContent, 'Revising Checkout flow.')
  const row = home.$$('section[aria-label="Designs"] .design.mini').find((r) => r.querySelector('.t')!.textContent === 'Checkout flow')!
  assert.equal(row.querySelector('.pill')!.textContent, 'Revising, 1 of 3')
})

test('when the agent needs an answer there is a warning card that says so', async () => {
  const home = await panel()
  const asking: Banner = { kind: 'needs-answer', tone: 'needs', text: 'Claude needs an answer', short: 'Claude needs an answer', slug: null, round: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'idle', banner: asking }))
  assert.equal(kind(banner(home)!), 'card callout tone warning')
  assert.equal(banner(home)!.querySelector('.say')!.textContent, 'Claude needs an answer')
  assert.equal(home.$$('.bannerhost button').length, 0)
  assert.equal(home.$('.headline .hl-pill')!.textContent, 'Claude needs an answer')
})

test('a state pushed for one design moves it into Needs you', async () => {
  const home = await panel()
  await home.pushStatus(statusFor('w1', home.state.designs))
  const titles = () => needsRows(home).map((row) => row.querySelector('.t')!.textContent)
  assert.deepEqual(titles(), ['Pricing page', 'Onboarding flow'])
  await home.pushState('w1', 'verbatim', stateOf({ changedArtboards: ['a', 'b'] }))
  assert.deepEqual(titles(), ['Pricing page', 'Onboarding flow', 'Verbatim · Identity directions'])
  assert.equal(needsRows(home).at(-1)!.querySelector('.s')!.textContent, '2 artboards changed.')
  assert.equal(home.$('section[aria-label="Needs you"] .count')!.textContent, '3')
})

test('a finished artboard shows its page as a script-free preview, and a pending one an empty box', async () => {
  const home = await panel()
  const checkout = design('checkout', 'Checkout flow', 0, stateOf({}, true))
  home.state.designs = [home.state.designs[0]!, home.state.designs[1]!, checkout, home.state.designs[3]!]
  // The panel reads the designs again, so the new time of the design is the one its previews are keyed by.
  await home.changed()
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
  const pagesBefore = home.requests.filter((r) => r.name === 'dc.artboard').length
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing(), banner: live }))
  const rows = [...banner(home)!.querySelectorAll('.tl li')]
  const boxes = rows.map((row) => row.querySelector('.bthumb')!)
  assert.equal(boxes.length, 4)
  assert.ok(boxes.every((box) => box.getAttribute('aria-hidden') === 'true'), 'the previews are decoration; the row names the artboard')
  assert.deepEqual(boxes.map((box) => box.classList.contains('empty')), [false, false, true, true])
  // A landscape page fills the 32 px width; a phone-sized page fills the 22 px height.
  const page = (at: number) => boxes[at]!.querySelector('.pg') as HTMLElement
  assert.equal(page(0).style.width, '32px')
  assert.equal(page(0).style.height, '20px')
  assert.equal(page(1).style.width, '10.2px')
  assert.equal(page(1).style.height, '22px')
  const frame = page(0).querySelector('iframe')!
  assert.equal(frame.getAttribute('sandbox'), '', 'no allow-scripts: the page runs no script')
  assert.equal(frame.getAttribute('loading'), 'lazy')
  assert.ok(frame.getAttribute('srcdoc')!.includes('<p>a</p>'), 'the frame shows the artboard\'s own page')
  assert.ok(frame.getAttribute('srcdoc')!.includes("default-src 'none'"), 'the page may load nothing')
  assert.ok(!frame.getAttribute('srcdoc')!.includes("script-src 'unsafe-inline'"), 'and the canvas\'s script policy is not in it')
  assert.equal(frame.style.width, '1440px')
  assert.equal(frame.style.height, '900px')
  assert.equal(boxes[2]!.querySelector('iframe'), null, 'the active artboard has no page yet')
  const pages = home.requests.filter((r) => r.name === 'dc.artboard').slice(pagesBefore)
  assert.deepEqual(pages.map((r) => [r.input.ws, r.input.slug, r.input.artboardId, r.input.offset]), [['w1', 'checkout', 'a', 0], ['w1', 'checkout', 'b', 0]], 'one page for each finished artboard, and none for the rest')
})

test('a redraw keeps each frame, and a page written again loads into the same frame', async () => {
  const home = await panel()
  const at = Date.now() - 60 * 60_000
  home.state.designs = home.state.designs.map((d) => (d.slug === 'checkout' ? { ...d, updatedAt: at, state: stateOf({}, true) } : d))
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
  // dc.home answers with the workspace's status too, so a refresh keeps the drawing on the banner.
  const push = (since: number) => home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', since), drawing: drawing(), banner: live }))
  home.state.statuses.w1 = statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing(), banner: live })
  await push(Date.now() - 90_000)
  await home.dom.settle(100)
  const frameOf = (index: number) => banner(home)!.querySelectorAll('.tl .bthumb')[index]!.querySelector('iframe')
  const first = frameOf(0)
  assert.ok(first, 'the first finished artboard has its frame')
  const requests = home.requests.filter((r) => r.name === 'dc.artboard').length
  // The same status again: the checklist is painted in place, so the frame is the same frame, and no page is asked for again.
  await push(Date.now() - 91_000)
  await home.dom.settle(100)
  assert.ok(frameOf(0) === first, 'the frame is kept')
  assert.equal(home.requests.filter((r) => r.name === 'dc.artboard').length, requests)
  // The design is written again (a newer time): the same frame gets the new page.
  home.state.designs = home.state.designs.map((d) => (d.slug === 'checkout' ? { ...d, updatedAt: at + 5_000 } : d))
  await home.changed()
  await home.dom.settle(100)
  assert.ok(frameOf(0) === first, 'the frame is kept when the page is written again')
  assert.equal(home.requests.filter((r) => r.name === 'dc.artboard').length, requests + 2, 'the finished pages are asked for again')
  home.state.statuses = {}
})

test('#91: a status in which one of three artboards has a new version fetches one page, whatever else in the design changed', async () => {
  const home = await panel()
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 3', short: 'Claude drawing 3/3', slug: 'checkout', round: null }
  const boards = (versions: string[]): DrawingProgress['artboards'] =>
    ['a', 'b', 'c'].map((id, at) => ({ id, title: `Page ${id}`, state: 'done' as const, width: 1440, height: 900, version: versions[at]! }))
  const asked = () => home.requests.filter((r) => r.name === 'dc.artboard').length
  const push = () => home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing({ artboards: boards(versions), position: 3, total: 3 }), banner: live }))
  let versions = ['v1', 'v1', 'v1']
  home.state.designs = home.state.designs.map((d) => (d.slug === 'checkout' ? { ...d, updatedAt: 1_000 } : d))
  await home.changed()
  const before = asked()
  await push()
  await home.dom.settle(100)
  assert.equal(asked() - before, 3, 'the first look at the checklist fetches each page')
  // Another file of the design changed (the design's time moves) and one page has a new version.
  home.state.designs = home.state.designs.map((d) => (d.slug === 'checkout' ? { ...d, updatedAt: 2_000 } : d))
  await home.changed()
  versions = ['v1', 'v2', 'v1']
  const second = asked()
  await push()
  await home.dom.settle(100)
  const fetched = home.requests.filter((r) => r.name === 'dc.artboard').slice(second)
  assert.deepEqual(fetched.map((r) => r.input.artboardId), ['b'], 'only the page whose version changed is fetched')
  // The design's time moves again and no version does: nothing is fetched.
  home.state.designs = home.state.designs.map((d) => (d.slug === 'checkout' ? { ...d, updatedAt: 3_000 } : d))
  await home.changed()
  const third = asked()
  await push()
  await home.dom.settle(100)
  assert.equal(asked(), third)
  home.state.statuses = {}
})

test('a page that can\'t be read leaves its box empty, and the rest of the checklist still draws', async () => {
  const home = await panel()
  home.state.failing.push('dc.artboard')
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
  const checkout = design('checkout', 'Checkout flow', 0, stateOf({}, true))
  home.state.designs = [home.state.designs[0]!, home.state.designs[1]!, checkout, home.state.designs[3]!]
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing({ slug: 'checkout', artboards: [{ id: 'x', title: 'Only page', state: 'done', width: 1440, height: null }] }), banner: live }))
  const box = banner(home)!.querySelector('.tl .bthumb')!
  assert.equal(box.querySelector('iframe'), null)
  assert.equal(box.classList.contains('empty'), true)
  assert.equal(banner(home)!.querySelector('.tl .t')!.textContent, 'Only page')
  home.state.failing.pop()
})

test('a narrow panel hides the previews, and reduced motion takes the fade away', async () => {
  const home = await panel()
  const css = [...home.dom.document.querySelectorAll('style')].map((style) => style.textContent).join('\n')
  assert.match(css, /@media \(max-width: 259px\) \{[^@]*\.tl \.bthumb, \.tiles \{ display: none; \}/)
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*\.tl \.bthumb iframe \{ transition: none; \}/)
})

// ---- Stop ----
const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
const drawingStatus = (home: Home, canStop?: boolean) => statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing(), banner: live, canStop })

test('Stop is hidden when the worker says it cannot work (older Orca, or an agent the plugin did not start)', async () => {
  const home = await panel()
  await home.pushStatus(drawingStatus(home, false))
  assert.equal(button(home, 'Stop'), undefined)
  assert.equal(button(home, 'Watch on canvas')!.disabled, false)
  assert.equal(home.$$('.bannerhost button[disabled]').length, 0, 'no disabled stand-in either')
})

test('Stop is a button after Watch on canvas when the worker says it can work, and asks the worker to stop this workspace', async () => {
  const home = await panel()
  await home.pushStatus(drawingStatus(home, true))
  const labels = home.$$('.bannerhost .acts button').map((b) => b.textContent!.trim())
  assert.deepEqual(labels, ['Watch on canvas', 'Stop'])
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.stop'), [{ name: 'dc.stop', input: { ws: 'w1' } }])
  // Pending: the label changes, it announces itself as busy, and pressing again sends nothing more.
  const pending = button(home, 'Stopping…')!
  assert.equal(pending.getAttribute('aria-disabled'), 'true')
  pending.click()
  await home.dom.settle()
  assert.equal(home.requests.filter((r) => r.name === 'dc.stop').length, 1)
  // The banner changes when the agent reports it stopped.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: { ...review, text: 'Claude stopped while drawing Checkout flow.', round: 9 } }))
  assert.ok(!banner(home), 'the Working card goes')
  assert.equal(button(home, 'Stopping…'), undefined)
})

test('when Stop fails the banner stays, says so, and the button comes back', async () => {
  const home = await panel()
  home.state.failing = ['dc.stop']
  await home.pushStatus(drawingStatus(home, true))
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(kind(banner(home)!), 'card working')
  const message = banner(home)!.querySelector('.stopfail')!
  assert.equal(message.textContent, "Couldn't stop the agent. Try again")
  assert.equal(message.getAttribute('role'), 'alert')
  assert.ok(button(home, 'Stop'), 'it can be tried again')
  // The same when Orca answers that nothing was interrupted.
  home.state.failing = []
  home.state.stopped = false
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.querySelector('.stopfail')!.textContent, "Couldn't stop the agent. Try again")
  // A try that works clears the message.
  home.state.stopped = true
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.querySelector('.stopfail'), null)
})

test('when Stop could not bring the agent\'s workspace to the front, the message names the workspace to open', async () => {
  const home = await panel()
  home.state.blocked = 'Orca · readme'
  // The last test left a Stop pending: the agent is done, then it works again.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: review }))
  await home.pushStatus(drawingStatus(home, true))
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.querySelector('.stopfail')!.textContent, "Couldn't stop the agent. Open Orca · readme and try again")
  home.state.blocked = ''
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.querySelector('.stopfail')!.textContent, "Couldn't stop the agent. Open its workspace and try again")
  home.state.blocked = undefined
  home.state.stopped = false
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.querySelector('.stopfail')!.textContent, "Couldn't stop the agent. Try again", 'any other failure keeps the plain message')
})

// ---- The design run and the workspace's attention are separate (review U2, re-review N7) ----

test('Claude drawing while an unrelated Codex waits: the Working card names Claude with Stop, and a separate callout says Codex needs an answer', async () => {
  const home = await panel()
  home.state.failing = []
  home.state.stopped = true
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: review }))
  const codex = { state: 'needs-answer' as const, agent: 'codex', name: 'Codex', terminalId: 'term-2', since: Date.now() - 5000 }
  await home.pushStatus({
    ...statusFor('w1', home.state.designs, { agent: codex, drawing: drawing(), canStop: true, banner: { kind: 'needs-answer', tone: 'needs', text: 'Codex needs an answer', short: 'Codex needs an answer', slug: null, round: null } }),
    run: agent('working', Date.now() - 90_000),
  })
  const cards = home.$$('.bannerhost .card')
  assert.deepEqual(cards.map(kind), ['card working', 'card callout tone warning'])
  assert.equal(cards[0]!.querySelector('.st .push')!.textContent, 'Claude', 'the drawing is Claude\'s')
  assert.deepEqual(home.$$('.bannerhost .acts button').map((b) => b.textContent!.trim()), ['Watch on canvas', 'Stop'])
  assert.equal(cards[1]!.querySelector('.st .push')!.textContent, 'Codex')
  assert.equal(cards[1]!.querySelector('.say')!.textContent, 'Codex needs an answer')
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.stop').at(-1), { name: 'dc.stop', input: { ws: 'w1' } })
})

// ---- Focus survives a status update (#79): the buttons are updated in place, and the composer card is not moved (checked in Chrome too) ----

test('a status update does not take the composer card out and put it back, so the brief keeps focus', async () => {
  const home = await panel()
  const card = home.$('.composercard')!
  const brief = home.$('.composercard textarea')!
  const removed: Node[] = []
  const observer = new home.dom.win.MutationObserver((records) => {
    for (const record of records) removed.push(...(record.removedNodes as unknown as Node[]))
  })
  observer.observe(home.dom.document.body as never, { childList: true, subtree: true })
  await home.pushStatus(drawingStatus(home, true))
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: review }))
  await home.changed()
  observer.disconnect()
  assert.equal(removed.includes(card as never), false, 'the composer card is not removed by a redraw')
  same(home.$('.composercard'), card, 'and it is the same card')
})

test('a status update keeps the Watch and Stop buttons as the same elements, so a focused Stop keeps focus', async () => {
  const home = await panel()
  // The Stop before this one may still be pending: the agent stopping clears it.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: review }))
  await home.pushStatus(drawingStatus(home, true))
  const stop = button(home, 'Stop')!
  const watch = button(home, 'Watch on canvas')!
  await home.pushStatus(drawingStatus(home, true))
  same(button(home, 'Stop'), stop, 'the same Stop button, not a new one')
  same(button(home, 'Watch on canvas'), watch, 'the same Watch button')
  stop.click()
  same(button(home, 'Stopping…'), stop, 'pressing Stop changes the same button in place')
  assert.equal(stop.getAttribute('aria-disabled'), 'true')
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: review }))
  same(button(home, 'Stopping…'), undefined, 'a finished run has no Stopping button left')
})

test('a Later is forgotten once the banner changes, so the same review shows again when the agent makes it again', async () => {
  const home = await panel()
  const pricing = () => needsRows(home).some((row) => row.querySelector('.t')!.textContent === 'Pricing page')
  // Start from a banner that is not the review, so an earlier Later does not hide it from the start.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 6 * 60_000) }))
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 4 * 60_000), banner: review }))
  assert.ok(pricing(), 'the review is in Needs you')
  button(home, 'Later')!.click()
  await home.dom.settle()
  assert.ok(!pricing(), 'put off')
  // Another banner in between: the review has changed, so the Later goes.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 3 * 60_000) }))
  assert.deepEqual(Object.keys(home.state.storage.get('home:later') as object), [], 'the stored Later is dropped')
  // The same review made again is a new thing to look at, not the one put off.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 2 * 60_000), banner: review }))
  assert.ok(pricing(), 'the review is back in Needs you')
})
