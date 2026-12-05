// A chosen workspace with no designs is a first run, even when other workspaces have some. A file loads its
// panel once (see test-home.ts), so this has a file of its own.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('a workspace with no designs shows the first run, and the designs elsewhere stay one row away', async () => {
  // The focused workspace (w2) has no designs; the designs in w1 are in another workspace.
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w2' })
  assert.equal(home.$('.hello')!.hidden, false)
  assert.equal(home.$('section[aria-label="Designs"] .st')!.hidden, true, 'the card has no title row and no list, only the other workspaces\' row')
  assert.deepEqual(home.$$('section[aria-label="Designs"] .design.mini').filter((row) => !row.closest('.others')), [], 'no row of its own')
  assert.equal(home.$('.more')!.textContent, '1 design in another workspace')
  assert.equal(home.$('.more')!.hidden, false)
})
