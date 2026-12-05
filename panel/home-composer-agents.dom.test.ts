// The composer's "Running agent" follows the agents: it names the kind, it goes when the terminal goes, and the select stays usable.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

const agentRow = { terminalId: 'term-1', title: 'Fishbone-design new request…', agent: 'claude', state: 'waiting', sessionId: 's1' }
let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1', agents: [agentRow] }))
const select = (home: Home) => home.$('#f-agent') as HTMLSelectElement
const values = (home: Home) => [...select(home).options].map((o) => o.value)

test('a running agent is named by its kind, not by its terminal title', async () => {
  const home = await panel()
  home.$('.new')!.click()
  await home.dom.settle(20)
  assert.equal(values(home)[0], 'running')
  assert.equal(select(home).options[0]!.text, 'Running agent: Claude')
  assert.equal(home.$('.agent .label')!.textContent, 'Claude')
  assert.equal(home.$('.agent .sub')!.textContent, 'running', 'the chip tells it from a new Claude')
})

test('when the agent goes away the choice falls back to a new agent and the select can be changed', async () => {
  const home = await panel()
  assert.equal(select(home).value, 'running')
  home.state.agents = []
  await home.emit('agent.status.changed')
  await home.dom.settle(200)
  assert.ok(!values(home).includes('running'))
  assert.equal(select(home).value, 'claude', 'the default choice')
  assert.equal(home.$('.agent .label')!.textContent, 'Claude')
  assert.equal(home.$('.agent .sub')!.textContent, '')
  assert.equal(select(home).disabled, false)
  select(home).value = 'codex'
  select(home).dispatchEvent(new home.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  assert.equal(home.$('.agent .label')!.textContent, 'Codex')
})

test('opening the composer asks for the agents again', async () => {
  const home = await panel()
  home.$('.cancel')?.click()
  home.state.agents = [agentRow]
  const before = home.requests.filter((r) => r.name === 'dc.agents').length
  home.$('.new')!.click()
  await home.dom.settle(250)
  assert.ok(home.requests.filter((r) => r.name === 'dc.agents').length > before, 'asked again')
  assert.equal(values(home)[0], 'running')
})

test('a closed workspace terminal (workspace.changed) refreshes the list too', async () => {
  const home = await panel()
  home.state.agents = []
  await home.emit('workspace.changed')
  await home.dom.settle(250)
  assert.ok(!values(home).includes('running'))
})
