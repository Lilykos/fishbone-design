// The other workspaces' disclosure opens as it was left in storage. A file loads its panel once (see
// test-home.ts), so this has a file of its own: its storage is set before the panel opens.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the other workspaces disclosure opens as it was left, with the chosen workspace first', async () => {
  const other = { ...design('docs-site', 'Docs site'), ws: 'w2', workspaceName: 'docs', project: 'Docs' }
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page'), other], focused: 'w1', storage: new Map([['home:othersOpen', true]]) })
  assert.equal(home.$('.ws-heading')!.textContent, 'Shop · main')
  assert.equal((home.$('.others') as HTMLDetailsElement).open, true)
  assert.deepEqual(home.$$('.list .design').filter((card) => !card.closest('.others')).map((card) => card.querySelector('b')!.textContent), ['Landing page'])
})
