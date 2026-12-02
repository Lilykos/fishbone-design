// The message for a chosen workspace with no designs spans the grid's full width (R9), so it does not wrap
// in one card's column. A file loads its panel once (see test-home.ts), so this has a file of its own.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('"No designs in this workspace yet." spans the whole grid, not one card column (R9)', async () => {
  // The focused workspace (w2) has no designs; the designs in w1 sit in the disclosure.
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w2' })
  const message = home.$('.list > .hint')!
  assert.equal(message.textContent, 'No designs in this workspace yet.')
  assert.equal(home.$('.list')!.className, 'list grid')
  // The span is set on the element itself (the stylesheet's grid rules are not computed in a DOM test).
  assert.equal(message.style.gridColumn, '1 / -1')
})
