import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the "Designs list" setting set to grid gives cards with the age under the title', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page', 2)], focused: 'w1', settings: { designsList: 'grid' } })
  const card = home.$('section[aria-label="All designs"] .grid .design.card')!
  assert.equal(card.querySelector('.t')!.textContent, 'Landing page')
  assert.equal(card.querySelector('.s')!.textContent, '3 h ago · 2 open comments')
  assert.equal(card.querySelector('.open')!.getAttribute('aria-label'), 'Open Landing page, 2 open comments')
})
