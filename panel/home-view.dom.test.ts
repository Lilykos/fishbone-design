import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the designs list is rows by default: All designs as mini rows with the age on the right', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' })
  const row = home.$('section[aria-label="All designs"] .design')!
  assert.equal(row.classList.contains('mini'), true)
  assert.equal(home.$('section[aria-label="All designs"] .grid'), null)
  assert.match(row.querySelector('.w')!.textContent!, /^3 h ago$/)
})
