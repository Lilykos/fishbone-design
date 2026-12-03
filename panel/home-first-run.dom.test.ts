// The first run leads: with no design in the chosen workspace, the explanation and the composer come before the
// other workspaces' designs, even when those are left open. A file loads its panel once (see test-home.ts), so
// this has a file of its own.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the first run comes before the other workspaces, even when those are left open', async () => {
  // The focused workspace (w2) has no designs; the one design is in w1. The other workspaces were left open.
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w2', storage: new Map([['home:othersOpen', true]]) })
  const following = home.dom.win.Node.DOCUMENT_POSITION_FOLLOWING
  assert.equal(home.$('.hello')!.hidden, false)
  assert.ok(home.$('.hello')!.compareDocumentPosition(home.$('.others')!) & following, 'the others come after the explanation')
  assert.ok(home.$('.firstrun .composer')!.compareDocumentPosition(home.$('.more')!) & following, 'and after the composer')
  assert.equal(home.$('.others')!.hidden, false)
  assert.deepEqual(home.$$('.others .design .t').map((t) => t.textContent), ['Landing page'])
})
