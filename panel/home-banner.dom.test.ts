// The banner follows the workspace's status: facts when idle, a review to do, the checklist while the agent draws,
// an answer it needs. One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import type { Banner, DrawingProgress } from '../shared/protocol.ts'
import { design, loadHome, stateOf, statusFor, type Home } from './test-home.ts'

const designs = () => [
  design('pricing', 'Pricing page', 0, stateOf({ resolved: 2 })),
  design('onboarding', 'Onboarding flow', 3, stateOf({ unsent: 3 })),
  design('checkout', 'Checkout flow'),
  design('verbatim', 'Verbatim · Identity directions'),
]
let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: designs(), focused: 'w1' }))
const banner = (home: Home) => home.$('.bannerhost .banner')
const review: Banner = { kind: 'review', tone: 'needs', text: 'Claude revised Pricing page and resolved 2 of your comments.', short: '1 to review', slug: 'pricing', round: 2 }
const agent = (state: 'working' | 'done', since: number) => ({ state, agent: 'claude', name: 'Claude', terminalId: 'term-1', since })
const button = (home: Home, text: string) => home.$$('.bannerhost button').find((b) => b.textContent!.trim() === text) as HTMLButtonElement | undefined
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

test('nothing happening: one line of facts, no card', async () => {
  const home = await panel()
  assert.equal(banner(home), null)
  assert.equal(home.$('.facts .text')!.textContent, '4 designs · 3 to send · Claude idle')
})

test('after a review: an amber card with the sentence, the round, and Review changes', async () => {
  const home = await panel()
  const since = Date.now() - 4 * 60_000
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', since), banner: review }))
  const card = banner(home)!
  assert.equal(card.className, 'banner needs')
  assert.match(card.querySelector('.who')!.textContent!, /Claude finished 4m ago/)
  assert.equal(card.querySelector('.who .side')!.textContent, 'Round 2')
  assert.equal(card.querySelector('.say')!.textContent, 'Claude revised Pricing page and resolved 2 of your comments.')
  assert.equal(card.querySelector('.say em')!.textContent, 'Pricing page', 'the design is underlined')
  assert.equal(home.$('.facts'), null)
  button(home, 'Review changes')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'pricing' })
})

test('Later puts the banner off until the next change, and remembers it', async () => {
  const home = await panel()
  button(home, 'Later')!.click()
  assert.equal(banner(home), null)
  assert.match(home.$('.facts .text')!.textContent!, /^4 designs · 3 to send · Claude finished$/)
  assert.deepEqual(Object.keys(home.state.storage.get('home:later') as object), ['w1'])
  // The same sentence stays put off, however often it is pushed again.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 5 * 60_000), banner: review }))
  assert.equal(banner(home), null)
  // A new change brings it back.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now()), banner: { ...review, text: 'Claude revised Pricing page.', round: 3 } }))
  assert.equal(banner(home)!.className, 'banner needs')
})

test('a review says when the agent finished: when the design last changed, or when its agent state began', async () => {
  const home = await panel()
  // With no agent running, the review's design changed four minutes ago, so the card says the agent finished then.
  home.state.designs = home.state.designs.map((d) => (d.slug === 'pricing' ? { ...d, updatedAt: Date.now() - 4 * 60_000 } : d))
  await home.changed()
  const none = { state: 'none' as const, agent: null, name: '', terminalId: null, since: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: none, banner: { ...review, text: 'The agent revised Pricing page and resolved 2 of your comments.' } }))
  assert.equal(banner(home)!.querySelector('.who .text')!.textContent, 'The agent finished 4m ago')
  assert.equal(banner(home)!.querySelector('.who .side')!.textContent, 'Round 2')
  // A name Orca knows is used in place of the fallback.
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('done', Date.now() - 2 * 60_000), banner: { ...review, text: 'Codex revised Pricing page and resolved 2 of your comments.' } }))
  assert.equal(banner(home)!.querySelector('.who .text')!.textContent, 'Claude finished 2m ago')
})

test('while the agent draws, the banner is the checklist of artboards, with Watch on canvas and no Stop unless Orca can stop it', async () => {
  const home = await panel()
  const checkout = design('checkout', 'Checkout flow', 0, stateOf({}, true))
  home.state.designs = [home.state.designs[0]!, home.state.designs[1]!, checkout, home.state.designs[3]!]
  const live: Banner = { kind: 'drawing', tone: 'live', text: 'Claude is drawing Checkout flow · 3 of 4', short: 'Claude drawing 3/4', slug: 'checkout', round: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 90_000), drawing: drawing(), banner: live }))
  const card = banner(home)!
  assert.equal(card.className, 'banner live')
  assert.equal(card.querySelector('.who .text')!.textContent, 'Claude is drawing · 1m')
  assert.equal(card.querySelector('.who .side')!.textContent, '3 of 4')
  assert.equal(card.querySelector('.say')!.textContent, 'Drawing Checkout flow, a new high-fidelity design.')
  assert.deepEqual([...card.querySelectorAll('.tl li')].map((li) => [li.querySelector('.t')!.textContent, li.className]), [
    ['Cart summary', 'done'],
    ['Shipping address', 'done'],
    ['Payment details', 'active'],
    ['Confirmation', ''],
  ])
  assert.equal(card.querySelector('.tl li.done')!.getAttribute('aria-label'), 'Cart summary, done')
  assert.equal(button(home, 'Stop'), undefined, 'no Stop when the worker did not say it can')
  button(home, 'Watch on canvas')!.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'checkout' })
})

test('the design being drawn is in Working, with how far along it is', async () => {
  const home = await panel()
  const working = home.$$('section[aria-label="Working"] .design')
  assert.deepEqual(working.map((row) => row.querySelector('.t')!.textContent), ['Checkout flow'])
  assert.equal(working[0]!.querySelector('.s')!.textContent, 'Drawing artboard 3 of 4')
  assert.equal(home.$('section[aria-label="Working"] .c')!.textContent, '1')
  assert.equal((home.$('section[aria-label="Working"] .sec .c:not(.num)') as HTMLElement).hidden, true, '"nothing right now" goes')
})

test('a revision says how many of the comments are done, in the banner and in Working', async () => {
  const home = await panel()
  const revising: Banner = { kind: 'revising', tone: 'live', text: 'Claude is revising Checkout flow', short: 'Claude revising', slug: 'checkout', round: null }
  const progress = drawing({ mode: 'revising', artboards: drawing().artboards.map((b, at) => ({ ...b, state: at === 0 ? 'done' : 'pending' })), position: 1, comments: { done: 1, total: 3 } })
  await home.pushStatus(statusFor('w1', home.state.designs, { agent: agent('working', Date.now() - 30_000), drawing: progress, banner: revising }))
  assert.equal(banner(home)!.querySelector('.who .text')!.textContent, 'Claude is revising · just started')
  assert.equal(banner(home)!.querySelector('.who .side')!.textContent, '1 of 3 comments done')
  assert.equal(banner(home)!.querySelector('.say')!.textContent, 'Revising Checkout flow.')
  assert.equal(home.$('section[aria-label="Working"] .design .s')!.textContent, 'Revising: 1 of 3 comments done')
})

test('when the agent needs an answer the banner is amber and says so', async () => {
  const home = await panel()
  const asking: Banner = { kind: 'needs-answer', tone: 'needs', text: 'Claude needs an answer', short: 'Claude needs an answer', slug: null, round: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'idle', banner: asking }))
  assert.equal(banner(home)!.className, 'banner needs')
  assert.equal(banner(home)!.querySelector('.say')!.textContent, 'Claude needs an answer')
  assert.equal(home.$$('.bannerhost button').length, 0)
})

test('a state pushed for one design moves it between the sections', async () => {
  const home = await panel()
  await home.pushStatus(statusFor('w1', home.state.designs))
  const titles = (name: string) => home.$$(`section[aria-label="${name}"] .design .t`).map((t) => t.textContent)
  assert.deepEqual(titles('Needs you'), ['Pricing page', 'Onboarding flow'])
  await home.pushState('w1', 'verbatim', stateOf({ changedArtboards: ['a', 'b'] }))
  assert.deepEqual(titles('Needs you'), ['Pricing page', 'Onboarding flow', 'Verbatim · Identity directions'])
  assert.equal(home.$$('section[aria-label="Needs you"] .design .s').at(-1)!.textContent, '2 artboards changed')
  assert.equal(home.$('section[aria-label="Needs you"] .c')!.textContent, '3')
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
  // A landscape page fills the 48 px width; a phone-sized page fills the 32 px height.
  const page = (at: number) => boxes[at]!.querySelector('.pg') as HTMLElement
  assert.equal(page(0).style.width, '48px')
  assert.equal(page(0).style.height, '30px')
  assert.equal(page(1).style.width, '14.8px')
  assert.equal(page(1).style.height, '32px')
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
  assert.match(css, /@container \(max-width: 240px\) \{ \.tl \.bthumb \{ display: none; \} \}/)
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
  assert.equal(banner(home)!.className, 'banner needs')
  assert.equal(button(home, 'Stopping…'), undefined)
})

test('when Stop fails the banner stays, says so, and the button comes back', async () => {
  const home = await panel()
  home.state.failing = ['dc.stop']
  await home.pushStatus(drawingStatus(home, true))
  button(home, 'Stop')!.click()
  await home.dom.settle()
  assert.equal(banner(home)!.className, 'banner live')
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
