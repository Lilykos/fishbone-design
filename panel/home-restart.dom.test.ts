// The panel reloads when its worker comes back (it said so, or a run id it asked for changed) and when the panel is shown again.
// One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { mock } from 'node:test'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= (mock.timers.enable({ apis: ['setInterval'] }), loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' })))
const loads = (home: Home) => home.requests.filter((r) => r.name === 'dc.home').length
const titles = (home: Home) => home.$$('section[aria-label="Designs"] .design.mini .t').map((node) => node.textContent!.trim())

test('the panel starts with what the worker has', async () => {
  const home = await panel()
  assert.equal(loads(home), 1)
  assert.deepEqual(titles(home), ['Landing page'])
})

test('when a restarted worker says it is ready, the panel loads again', async () => {
  const home = await panel()
  home.state.designs = [design('landing', 'Landing page'), design('pricing', 'Pricing page')]
  home.state.worker = 'run-2'
  await home.post('dc.ready', { worker: 'run-2' })
  assert.equal(loads(home), 2)
  assert.deepEqual(titles(home).sort(), ['Landing page', 'Pricing page'])
})

test('a worker that restarted without the panel hearing it is found by the next question to it', async () => {
  const home = await panel()
  home.state.designs = [design('landing', 'Landing page'), design('pricing', 'Pricing page'), design('checkout', 'Checkout')]
  const before = loads(home)
  mock.timers.tick(15_000)
  await home.dom.settle(10)
  assert.equal(loads(home), before, 'the same worker run: nothing to load')
  assert.ok(home.requests.some((r) => r.name === 'dc.ping'))
  home.state.worker = 'run-3'
  mock.timers.tick(15_000)
  await home.dom.settle(10)
  assert.equal(loads(home), before + 1)
  assert.equal(titles(home).length, 3)
})

test('showing the panel again loads again, but not right after a load', async () => {
  const home = await panel()
  const show = () => document.dispatchEvent(new home.dom.win.Event('visibilitychange') as unknown as Event)
  const before = loads(home)
  show()
  await home.dom.settle(10)
  assert.equal(loads(home), before, 'it just loaded')
  await home.dom.settle(1_100)
  home.state.designs = [design('landing', 'Landing page')]
  show()
  await home.dom.settle(10)
  assert.equal(loads(home), before + 1)
  assert.deepEqual(titles(home), ['Landing page'])
  // The window getting focus back does the same.
  await home.dom.settle(1_100)
  home.state.designs = [design('landing', 'Landing page'), design('pricing', 'Pricing page')]
  window.dispatchEvent(new home.dom.win.Event('focus') as unknown as Event)
  await home.dom.settle(10)
  assert.equal(titles(home).length, 2)
})
