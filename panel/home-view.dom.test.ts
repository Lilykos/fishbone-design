import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the designs list is rows by default: Designs as mini rows with the age at the end of the title line', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' })
  const row = home.$('section[aria-label="Designs"] .design')!
  assert.equal(row.classList.contains('mini'), true)
  assert.equal(home.$('section[aria-label="Designs"] .grid'), null)
  assert.match(row.querySelector('.w')!.textContent!, /^3h$/)
})
