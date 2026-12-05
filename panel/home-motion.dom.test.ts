// Section entrance (UI guide §8): a section that appears gets the entrance once; the first second after load staggers by 60 ms;
// reduced motion keeps a short fade only. One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { css } from './home-css.ts'
import { design, loadHome, stateOf, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('a', 'A', 0, stateOf({ resolved: 1 })), design('b', 'B')], focused: 'w1' }))

test('the sections that are on screen enter in order, 60 ms apart, during the first second', async () => {
  const home = await panel()
  const entering = home.$$('.sections > .card').filter((card) => card.classList.contains('enter'))
  assert.deepEqual(entering.map((card) => card.getAttribute('aria-label')), ['Needs you', 'Designs'])
  const delays = entering.map((card) => Number.parseInt(card.style.getPropertyValue('--enter-delay'), 10))
  assert.ok(delays[1]! - delays[0]! === 60 && delays[0]! % 60 === 0, `staggered by 60 ms: ${delays.join(', ')}`)
})

test('a section that leaves and returns enters again, at once once the first second is over', async () => {
  const home = await panel()
  await home.dom.settle(1_100)
  home.$('.new')!.click()
  assert.equal(home.$('.sections')!.hidden, true)
  home.$('.cancel')!.click()
  const designs = home.$('section[aria-label="Designs"]')!
  assert.ok(designs.classList.contains('enter'))
  assert.equal(designs.style.getPropertyValue('--enter-delay'), '0ms')
})

test('the entrance is a fade, a 12px rise and a 4px blur over 300 ms; reduced motion keeps only a fade of 150 ms', () => {
  assert.match(css, /\.enter \{ animation: enter var\(--fb-dur-enter\) var\(--fb-ease\) both; animation-delay: var\(--enter-delay, 0ms\); \}/)
  assert.match(css, /@keyframes enter \{ from \{ opacity: 0; transform: translateY\(12px\); filter: blur\(4px\); \} \}/)
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*\.enter \{ animation: fade 150ms linear both; animation-delay: 0ms; \}/)
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*\.spin, \.bar i\.work \{ animation: none; \}/)
})
