// The design rows in a DOM: the panel's edges, and a thumbnail's placeholder before its cover draws.
// One panel per file (see test-home.ts), so this file loads it once.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' })

test('the bottom keeps Orca\'s floating button clear, and the rows have no side gutter of their own', () => {
  const win = home.dom.win as unknown as { getComputedStyle(node: Element): { paddingRight: string; paddingBottom: string } }
  const body = win.getComputedStyle(home.dom.document.body)
  assert.equal(body.paddingBottom, '56px')
  assert.ok(['', '0px'].includes(body.paddingRight), 'the sections set their own 12px sides')
})

test('a thumbnail shows the design title as a placeholder until its cover is drawn', () => {
  assert.equal(home.$('.design .thumb .ph')!.textContent, 'Landing page')
  assert.equal(home.$('.design .thumb iframe'), null, 'no frame until the cover loads')
})
