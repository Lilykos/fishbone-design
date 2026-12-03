// The other workspaces' designs open as they were left in storage. A file loads its panel once (see
// test-home.ts), so this has a file of its own: its storage is set before the panel opens.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the other workspaces open as they were left, under their own name', async () => {
  const other = { ...design('docs-site', 'Docs site'), ws: 'w2', workspaceName: 'docs', project: 'Docs' }
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page'), other], focused: 'w1', storage: new Map([['home:othersOpen', true]]) })
  assert.equal(home.$('.more')!.getAttribute('aria-expanded'), 'true')
  assert.equal(home.$('.others')!.hidden, false)
  assert.equal(home.$('.others .ws-heading')!.textContent, 'Docs · docs')
  assert.deepEqual(home.$$('.others .design .t').map((t) => t.textContent), ['Docs site'])
})
