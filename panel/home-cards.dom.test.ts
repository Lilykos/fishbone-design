// The Recent cards in a DOM: the list's edges, and a thumbnail's placeholder before its cover draws.
// One panel per file (see test-home.ts), so this file loads it once.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

const home = await loadHome(Window, { designs: [design('landing', 'Landing page')] })

test('the Recent list has no right gutter of its own, so its cards line up with the composer', () => {
  const win = home.dom.win as unknown as { getComputedStyle(node: Element): { paddingRight: string; paddingBottom: string } }
  const body = win.getComputedStyle(home.dom.document.body)
  // The composer and the cards share the body's 12px sides; the list adds none.
  assert.equal(body.paddingRight, '12px')
  assert.ok(['', '0px'].includes(win.getComputedStyle(home.$('.list')!).paddingRight), 'no padding on the list')
  // The floating button's clearance is kept at the bottom, where the last card ends.
  assert.equal(body.paddingBottom, '56px')
})

test('a thumbnail shows the design title as a placeholder until its cover is drawn', () => {
  assert.equal(home.$('.list .design .thumb .ph')!.textContent, 'Landing page')
  assert.equal(home.$('.list .design .thumb iframe'), null, 'no frame until the cover loads')
})
