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

const sendTextFake = (hasInterrupt: boolean, accepted = true) => {
  const calls: Array<[string, any]> = []
  return {
    calls,
    host: {
      has: (method: string) => hasInterrupt && method === 'agent.interrupt',
      async call(method: string, params?: unknown) {
        calls.push([method, params])
        if (method === 'agent.interrupt') return { interrupted: true }
        return { accepted }
      },
    },
  }
}

test('Stop is offered for Claude and Codex in a terminal this worker started, even without agent.interrupt', () => {
  markOwned('ours')
  assert.equal(canStop(fake(false).host, 'ours', 'claude'), true)
  assert.equal(canStop(fake(false).host, 'ours', 'codex'), true)
  assert.equal(canStop(fake(true).host, 'ours', 'claude'), true)
})

test('no Stop for a terminal not started here, an unknown agent without agent.interrupt, or no terminal', () => {
  markOwned('ours')
  assert.equal(canStop(fake(true).host, 'theirs', 'claude'), false)
  assert.equal(canStop(fake(false).host, 'ours', 'gemini'), false)
  assert.equal(canStop(fake(false).host, 'ours', null), false)
  assert.equal(canStop(fake(true).host, null, 'claude'), false)
  assert.equal(canStop({ call: async () => ({}) }, 'ours', 'gemini'), false, 'a host with no has()')
  assert.equal(canStop(fake(true).host, 'ours', 'gemini'), true, 'agent.interrupt does not need to know the agent')
})

test('without agent.interrupt, Stop types a single Escape, no Enter, and never Ctrl+C', async () => {
  markOwned('ours')
  const { host, calls } = sendTextFake(false)
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail), { stopped: true })
  assert.deepEqual(calls, [['terminal.sendText', { terminalId: 'ours', text: '\u001b', enter: false }]])
  assert.ok(!JSON.stringify(calls).includes('\\u0003'))
})

test('agent.interrupt is preferred when the host has it, and no Escape is typed', async () => {
  markOwned('ours')
  const { host, calls } = sendTextFake(true)
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail), { stopped: true })
  assert.deepEqual(calls, [['agent.interrupt', { terminalId: 'ours' }]])
})

test('Stop says not stopped when Orca does not accept the Escape, and passes a refusal on', async () => {
  markOwned('ours')
  assert.deepEqual(await stopAgent(sendTextFake(false, false).host, [row('ours')], Date.now(), fail), { stopped: false })
  const refusing = { has: () => false, async call(): Promise<unknown> { throw fail('refused') } }
  await assert.rejects(() => stopAgent(refusing, [row('ours')], Date.now(), fail))
  const interruptRefused = { has: () => true, async call(): Promise<unknown> { throw fail('refused') } }
  await assert.rejects(() => stopAgent(interruptRefused, [row('ours')], Date.now(), fail))
})

test('Stop sends nothing for a terminal this worker did not start, an unknown agent, or an agent that is not working', async () => {
  markOwned('ours')
  const gemini = { ...row('ours'), agent: 'gemini' } as AgentRow
  for (const rows of [[row('theirs')], [gemini], [row('ours', 'waiting')], []]) {
    const { host, calls } = sendTextFake(false)
    await assert.rejects(() => stopAgent(host, rows, Date.now(), fail))
    assert.equal(calls.length, 0)
  }
})

test('the status the worker pushes says canStop is true for an owned Claude on an Orca without agent.interrupt (Escape fallback)', async () => {
  resetWorkspaceCache()
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const host = mockHost({
    storage: { owned: { ours: { ws: 'w1', at: Date.now() } } } as never,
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
  assert.equal((pushed.at(-1)!.payload as any).status.canStop, true)
  await worker.deactivate()
})
