// The workspace picker and the "designs in other workspaces" row follow Orca's live list of workspaces: a project added
// shows up and is followed, and a removed one's designs stop counting. One panel is loaded for the whole file (see test-home.ts).
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, WORKSPACES, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const there = (slug: string, title: string, ws: string) => ({ ...design(slug, title), ws, workspaceName: ws === 'w2' ? 'docs' : 'main', project: ws === 'w2' ? 'Docs' : 'Shop' })
const panel = () => (loaded ??= loadHome(Window, { designs: [there('landing', 'Landing page', 'w1'), there('guide', 'Guide', 'w2'), there('faq', 'FAQ', 'w2')], focused: 'w1' }))
const picker = (home: Home) => home.$('#f-ws') as HTMLSelectElement
const options = (home: Home) => [...picker(home).options].map((option) => option.value).filter(Boolean)
const others = (home: Home) => home.$('button.more')!.textContent!.trim()
const NEW = { ws: 'w3', name: 'main', project: 'Tea shop' }

test('the picker lists the workspaces Orca has, and the others row counts their designs', async () => {
  const home = await panel()
  assert.deepEqual(options(home), ['w1', 'w2'])
  assert.equal(others(home), '2 designs in other workspaces')
})

test('a project added in Orca is listed and followed when its workspace is opened, without the worker restarting', async () => {
  const home = await panel()
  home.state.workspaces = [...WORKSPACES, NEW]
  home.state.focused = 'w3'
  await home.emit('workspace.changed')
  assert.deepEqual(options(home), ['w1', 'w2', 'w3'])
  assert.equal(picker(home).value, 'w3')
})

test('the worker saying the workspaces changed lists a new one and follows Orca to it', async () => {
  const home = await panel()
  home.state.workspaces = WORKSPACES
  home.state.focused = 'w1'
  await home.post('dc.workspaces')
  assert.deepEqual(options(home), ['w1', 'w2'])
  assert.equal(picker(home).value, 'w1')
  // Orca is on the new workspace before the panel's list has it; the push that follows finds it.
  home.state.focused = 'w3'
  await home.emit('workspace.changed')
  assert.equal(picker(home).value, 'w1', 'not listed yet')
  home.state.workspaces = [...WORKSPACES, NEW]
  await home.post('dc.workspaces')
  assert.deepEqual(options(home), ['w1', 'w2', 'w3'])
  assert.equal(picker(home).value, 'w3')
})

test('designs of a workspace that is no longer listed are not counted as being in other workspaces', async () => {
  const home = await panel()
  home.state.focused = 'w1'
  await home.emit('workspace.changed')
  home.state.workspaces = [WORKSPACES[0]!]
  // The designs the worker still sent include the removed workspace's: only the live list decides.
  await home.post('dc.workspaces')
  assert.equal(home.$('button.more')!.hidden, true, 'nothing is left in other workspaces')
  assert.equal(picker(home).hidden, true, 'one workspace: no picker')
})
