// Stop: only offered when Orca has agent.interrupt and the agent runs in a terminal this worker started.
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { initCanvas } from './store.ts'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { markOwned } from './owned.ts'
import { canStop, stopAgent } from './stop.ts'
import type { AgentRow } from '../shared/protocol.ts'
import { resetWorkspaceCache } from './workspace.ts'

const row = (terminalId: string, state: AgentRow['state'] = 'working'): AgentRow => ({ terminalId, title: 'Claude', agent: 'claude', state, sessionId: 's1', stateStartedAt: Date.now() - 1000 } as AgentRow)
const fail = (message: string) => Object.assign(new Error(message), { code: 'action_failed' })
const fake = (has: boolean, answer: unknown = { interrupted: true }) => {
  const calls: Array<[string, unknown]> = []
  return {
    calls,
    host: {
      has: (method: string) => has && method === 'agent.interrupt',
      async call(method: string, params?: unknown) {
        calls.push([method, params])
        if (answer instanceof Error) throw answer
        return answer
      },
    },
  }
}

test('Stop is offered for an agent in a terminal this worker started, when Orca has agent.interrupt', () => {
  markOwned('ours')
  assert.equal(canStop(fake(true).host, 'ours'), true)
})

test('no Stop when Orca has no agent.interrupt (today\'s Orca) or the terminal was not started here', () => {
  markOwned('ours')
  assert.equal(canStop(fake(false).host, 'ours'), false)
  assert.equal(canStop(fake(true).host, 'theirs'), false)
  assert.equal(canStop(fake(true).host, null), false)
  assert.equal(canStop({ call: async () => ({}) }, 'ours'), false, 'a host with no has()')
})

test('stopAgent interrupts the working agent by its terminal id', async () => {
  markOwned('ours')
  const { host, calls } = fake(true)
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail), { stopped: true })
  assert.deepEqual(calls, [['agent.interrupt', { terminalId: 'ours' }]])
})

test('stopAgent says not stopped when Orca did not interrupt, and passes Orca\'s refusal on', async () => {
  markOwned('ours')
  assert.deepEqual(await stopAgent(fake(true, { interrupted: false }).host, [row('ours')], Date.now(), fail), { stopped: false })
  await assert.rejects(() => stopAgent(fake(true, fail('refused')).host, [row('ours')], Date.now(), fail))
})

test('stopAgent never calls Orca for an agent this worker did not start, one that is not working, or with no API', async () => {
  markOwned('ours')
  for (const [has, rows] of [[true, [row('theirs')]], [true, [row('ours', 'waiting')]], [false, [row('ours')]], [true, []]] as const) {
    const { host, calls } = fake(has)
    await assert.rejects(() => stopAgent(host, [...rows], Date.now(), fail))
    assert.equal(calls.length, 0)
  }
})

test('the status the worker pushes says canStop is false on an Orca without agent.interrupt', async () => {
  resetWorkspaceCache()
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  markOwned('ours')
  const host = mockHost({
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [] },
      'agents.list': { agents: [{ terminalId: 'ours', title: 'Claude', agent: 'claude', state: 'working', stateStartedAt: Date.now() - 1000, sessionId: 's1', task: null }] },
      'notifications.show': { shown: true },
      'statusBar.update': {},
    },
  })
  const worker = await mountWorker(main, { host })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'working', receivedAt: Date.now(), terminalId: 'ours' })
  const pushed = worker.posts.filter((p) => p.event === 'dc.status')
  assert.equal((pushed.at(-1)!.payload as any).status.canStop, false)
  await worker.deactivate()
})
