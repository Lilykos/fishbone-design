// "Show all" is about the list it sits under (live check T05, finding B): a workspace with 2 designs offers no "Show all 21"
// because other workspaces hold 19; the other workspaces' list has its own row when it runs long.
// One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

const at = (ws: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...design(`${ws}-${i}`, `${ws} design ${i}`), ws, workspaceName: ws === 'w2' ? 'docs' : 'main', project: ws === 'w2' ? 'Docs' : 'Shop', updatedAt: Date.now() - i * 60_000 }))
let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [...at('w1', 2), ...at('w2', 19)], focused: 'w1' }))
const visible = (node: HTMLElement | null) => !!node && !node.hidden && !node.closest('[hidden]')
const showAllRows = (home: Home) => home.$$('.designs button.linkrow.action:not(.more)').filter(visible).map((b) => b.textContent!.trim())
const ownRows = (home: Home) => home.$$('.designs > div > div > .design').filter(visible).length
const otherRows = (home: Home) => home.$$('.designs .others .design').filter(visible).length

test('a workspace with 2 designs offers no Show all for the 19 in other workspaces', async () => {
  const home = await panel()
  assert.equal(home.$('button.more')!.textContent!.trim(), '19 designs in other workspaces')
  assert.deepEqual(showAllRows(home), [])
})

test('the other workspaces\' list, opened, shows 12 and its own Show all with its own count', async () => {
  const home = await panel()
  home.$('button.more')!.click()
  await home.dom.settle(20)
  assert.equal(otherRows(home), 12)
  assert.deepEqual(showAllRows(home), ['Show all 19'])
  const row = home.$$('.designs button.linkrow.action:not(.more)').find((b) => visible(b))!
  assert.ok(row.closest('.others'), 'the row sits under that list')
  row.click()
  await home.dom.settle(20)
  assert.equal(otherRows(home), 19)
  assert.deepEqual(showAllRows(home), [])
})

test('a workspace with 14 designs says Show all 14, its own count', async () => {
  const home = await panel()
  home.state.designs = [...at('w1', 14), ...at('w2', 3)]
  home.state.focused = 'w2'
  await home.emit('workspace.changed')
  home.state.focused = 'w1'
  await home.emit('workspace.changed')
  await home.changed()
  assert.equal(ownRows(home), 12)
  assert.deepEqual(showAllRows(home), ['Show all 14'])
})
