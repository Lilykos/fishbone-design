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
    { id: 'a', title: 'Cart summary', state: 'done' },
    { id: 'b', title: 'Shipping address', state: 'done' },
    { id: 'c', title: 'Payment details', state: 'active' },
    { id: 'd', title: 'Confirmation', state: 'pending' },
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
