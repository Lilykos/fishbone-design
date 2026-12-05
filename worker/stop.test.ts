// Stop: only offered when Orca has agent.interrupt and the agent runs in a terminal this worker started.
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { initCanvas } from './store.ts'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { markOwned } from './owned.ts'
import { canStop, followRun, stopAgent, stopTarget } from './stop.ts'
import type { Run } from './focus.ts'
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
        if (method === 'workspace.readContext') return { branch: 'main', displayName: 'x', terminals: [{ id: 'ours' }] }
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
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [{ id: 'ours' }] },
      'agents.list': { agents: [{ terminalId: 'ours', title: 'Claude', agent: 'claude', state: 'working', stateStartedAt: Date.now() - 1000, sessionId: 's1', task: null }] },
      'notifications.show': { shown: true },
      'statusBar.update': {},
      'terminal.sendText': { accepted: true },
    },
  })
  const worker = await mountWorker(main, { host })
  // Stop is for the agent the design was sent to.
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'ours' })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'working', receivedAt: Date.now(), terminalId: 'ours' })
  const pushed = worker.posts.filter((p) => p.event === 'dc.status')
  assert.equal((pushed.at(-1)!.payload as any).status.canStop, true)
  await worker.deactivate()
})

// ---- Another workspace is focused (Orca 1.4.287: terminal.sendText only reaches the focused workspace) ----

/** A host where `ours` lives in a workspace that is focused only after terminal.focus (when `focusWorks`). */
const twoWorkspaces = (options: { focusedAlready?: boolean; focusWorks?: boolean; focusResult?: boolean; hasFocus?: boolean } = {}) => {
  const calls: Array<[string, any]> = []
  let focused = options.focusedAlready === true
  return {
    calls,
    host: {
      has: (method: string) => method === 'terminal.focus' && options.hasFocus !== false,
      async call(method: string, params?: unknown) {
        calls.push([method, params])
        if (method === 'workspace.readContext') return { workspaceId: 'w', branch: 'main', displayName: 'x', terminals: focused ? [{ id: 'ours' }] : [{ id: 'other' }] }
        if (method === 'terminal.focus') {
          if (options.focusWorks !== false) focused = true
          return { focused: options.focusResult ?? options.focusWorks !== false }
        }
        if (method === 'terminal.sendText') {
          if (!focused) throw fail('terminal is outside the active worktree')
          return { accepted: true }
        }
        throw new Error('unexpected ' + method)
      },
    },
  }
}
const quick = { stepMs: 1, maxMs: 50 }

test('Stop in the focused workspace sends the Escape and does not switch', async () => {
  markOwned('ours')
  const { host, calls } = twoWorkspaces({ focusedAlready: true })
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail, quick), { stopped: true })
  assert.deepEqual(calls.map(([method]) => method), ['workspace.readContext', 'terminal.sendText'])
})

test('Stop for an agent in another workspace switches there first, then sends the one Escape', async () => {
  markOwned('ours')
  const { host, calls } = twoWorkspaces()
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail, quick), { stopped: true })
  const methods = calls.map(([method]) => method)
  assert.deepEqual(methods.filter((method) => method !== 'workspace.readContext'), ['terminal.focus', 'terminal.sendText'])
  assert.ok(methods.indexOf('terminal.focus') < methods.indexOf('terminal.sendText'), 'focus comes before the Escape')
  assert.deepEqual(calls.find(([method]) => method === 'terminal.focus')![1], { terminalId: 'ours' })
  assert.deepEqual(calls.at(-1), ['terminal.sendText', { terminalId: 'ours', text: '\u001b', enter: false }])
  assert.equal(methods.filter((method) => method === 'terminal.sendText').length, 1)
})

test('Stop waits until Orca reports the workspace focused before it sends', async () => {
  markOwned('ours')
  const calls: string[] = []
  let reads = 0
  const host = {
    has: (method: string) => method === 'terminal.focus',
    async call(method: string) {
      calls.push(method)
      if (method === 'workspace.readContext') return { branch: 'm', displayName: 'x', terminals: ++reads > 3 ? [{ id: 'ours' }] : [] }
      if (method === 'terminal.focus') return { focused: true }
      return { accepted: true }
    },
  }
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail, quick), { stopped: true })
  assert.equal(calls.filter((method) => method === 'workspace.readContext').length, 4, 'read until it was focused')
  assert.equal(calls.at(-1), 'terminal.sendText')
})

test('when Orca will not focus the agent\'s workspace, Stop sends nothing and says the person has to open it', async () => {
  markOwned('ours')
  for (const options of [{ focusResult: false }, { hasFocus: false }]) {
    const { host, calls } = twoWorkspaces({ focusWorks: false, ...options })
    assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail, quick), { stopped: false, blocked: true })
    assert.ok(!calls.some(([method]) => method === 'terminal.sendText'), 'no Escape into a workspace that is not shown')
  }
  const throwing = { has: (method: string) => method === 'terminal.focus', async call(method: string): Promise<unknown> { if (method === 'workspace.readContext') return { terminals: [] }; throw fail('refused') } }
  assert.deepEqual(await stopAgent(throwing, [row('ours')], Date.now(), fail, quick), { stopped: false, blocked: true })
})

test('dc.stop names the workspace to open when Stop is blocked', async () => {
  resetWorkspaceCache()
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const host = mockHost({
    storage: { owned: { ours: { ws: 'w1', at: Date.now() } } } as never,
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [{ id: 'ours' }] },
      'agents.list': { agents: [{ terminalId: 'ours', title: 'Claude', agent: 'claude', state: 'working', stateStartedAt: Date.now() - 1000, sessionId: 's1', task: null }] },
      'terminal.focus': { focused: false },
      'terminal.sendText': { accepted: true },
      'statusBar.update': {},
    },
  })
  const worker = await mountWorker(main, { host })
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'ours' })
  // The person has since moved to another workspace, and Orca will not bring this one back.
  host.respond('workspace.readContext', { workspaceId: 'other', branch: 'main', displayName: 'x', terminals: [{ id: 'other' }] })
  const answer = await worker.request('dc.stop', { ws: 'w1' })
  assert.equal(answer.stopped, false)
  assert.equal(answer.blocked, true)
  assert.equal(typeof answer.workspace, 'string')
  assert.equal((host.callsOf('terminal.sendText') as any[]).filter((call) => call.text === '\u001b').length, 0)
  await worker.deactivate()
})

// ---- Stop is for the agent on the design, not the workspace's most urgent one (review U2) ----

/** A worker whose workspace lists `rows` (each owned), with terminal.sendText recorded. */
async function stopWorker(rows: Array<{ terminalId: string; agent: string; state: string; sessionId: string }>) {
  resetWorkspaceCache()
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  let listed = rows.map((r) => ({ ...r, title: r.agent, stateStartedAt: Date.now() - 1000, task: null }))
  const owned = Object.fromEntries(rows.map((r) => [r.terminalId, { ws: 'w1', at: Date.now() }]))
  const host = mockHost({
    storage: { owned } as never,
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: rows.map((r) => ({ id: r.terminalId })) },
      'agents.list': () => ({ agents: listed }),
      'terminal.sendText': { accepted: true },
      'notifications.show': { shown: true },
      'statusBar.update': {},
    },
  })
  const worker = await mountWorker(main, { host })
  const setState = (terminalId: string, state: string) => { listed = listed.map((r) => (r.terminalId === terminalId ? { ...r, state } : r)) }
  return { root, host, worker, setState }
}

const escapes = (host: any) => (host.callsOf('terminal.sendText') as any[]).filter((call) => call.text === '\u001b').map((call) => call.terminalId)

test('Stop goes to the agent the design was sent to, even when another agent waits for an answer', async () => {
  const { host, worker, setState } = await stopWorker([
    { terminalId: 'codex', agent: 'codex', state: 'waiting', sessionId: 'sx' },
    { terminalId: 'claude', agent: 'claude', state: 'done', sessionId: 'sc' },
  ])
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'claude' })
  setState('claude', 'working')
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.canStop, true)
  assert.deepEqual(await worker.request('dc.stop', { ws: 'w1' }), { stopped: true })
  assert.deepEqual(escapes(host), ['claude'])
  await worker.deactivate()
})

test('with two agents working, Stop goes to the one the design was sent to', async () => {
  const { host, worker, setState } = await stopWorker([
    { terminalId: 'a', agent: 'claude', state: 'working', sessionId: 'sa' },
    { terminalId: 'b', agent: 'claude', state: 'done', sessionId: 'sb' },
  ])
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'b' })
  setState('b', 'working')
  assert.deepEqual(await worker.request('dc.stop', { ws: 'w1' }), { stopped: true })
  assert.deepEqual(escapes(host), ['b'])
  await worker.deactivate()
})

test('Stop is for the session recorded as the design\'s author when the worker sent it nothing and it is the one agent working', async () => {
  const { root, host, worker } = await stopWorker([
    { terminalId: 'a', agent: 'claude', state: 'done', sessionId: 'sa' },
    { terminalId: 'b', agent: 'claude', state: 'working', sessionId: 'sb' },
  ])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, id: 'x', agents: { minimal: 'claude:sb' } }))
  writeFileSync(path.join(root, 'fishbone-design/minimal/a.html'), '<h1 data-dc-id="title">Changed by the agent</h1>')
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.slug, 'minimal')
  assert.equal(status.canStop, true)
  assert.deepEqual(await worker.request('dc.stop', { ws: 'w1' }), { stopped: true })
  assert.deepEqual(escapes(host), ['b'])
  await worker.deactivate()
})

test('RR2-4: a design\'s old author never gets Stop for a turn that may be another\'s: with two agents working, Stop is not offered', async () => {
  // Claude (sb) drew this design long ago and now works on something else; another agent revises it.
  const { root, host, worker } = await stopWorker([
    { terminalId: 'a', agent: 'codex', state: 'working', sessionId: 'sa' },
    { terminalId: 'b', agent: 'claude', state: 'working', sessionId: 'sb' },
  ])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, id: 'x', agents: { minimal: 'claude:sb' } }))
  writeFileSync(path.join(root, 'fishbone-design/minimal/a.html'), '<h1 data-dc-id="title">Changed by the other agent</h1>')
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.slug, 'minimal')
  assert.equal(status.canStop, false, 'it cannot be told whose turn drew this, so there is no Stop')
  await assert.rejects(worker.request('dc.stop', { ws: 'w1' }), (e: any) => /\[agent_stop\]/.test(e.message))
  assert.deepEqual(escapes(host), [], 'nothing is typed into the old author\'s terminal')
  await worker.deactivate()
})

test('RR2-4: stopTarget by author only when that session is the one agent working', () => {
  const now = Date.now()
  const recorded = { landing: 'claude:s1' }
  const drawing = { slug: 'landing', mode: 'revising' as const }
  const author = working('ours', now - 5000)
  const other = { ...working('theirs', now - 5000), sessionId: 's2' } as AgentRow
  assert.equal(stopTarget([author, other], now, drawing, null, recorded), null, 'two working: whose turn is it')
  assert.equal(stopTarget([author, { ...other, state: 'done' } as AgentRow], now, drawing, null, recorded)?.terminalId, 'ours', 'the author alone is working')
  assert.equal(stopTarget([other], now, drawing, null, recorded), null, 'the author is not working')
  // Another run (a different design) in the same terminal does not turn the author into a stop target next to a second agent.
  assert.equal(stopTarget([author, other], now, drawing, { terminalId: 'ours', slug: 'pricing', at: now - DAY }, recorded), null)
})

test('when the agent on the design is not known, Stop is not offered and sends nothing', async () => {
  const { host, worker } = await stopWorker([{ terminalId: 'a', agent: 'claude', state: 'working', sessionId: 'sa' }])
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.canStop, false)
  await assert.rejects(worker.request('dc.stop', { ws: 'w1' }), (e: any) => /\[agent_stop\]/.test(e.message))
  assert.deepEqual(escapes(host), [])
  await worker.deactivate()
})

// ---- Stop is for the turn the request started, not a later one in the same terminal (re-review N7) ----

const DAY = 86_400_000
const working = (terminalId: string, since: number): AgentRow => ({ terminalId, title: 'Claude', agent: 'claude', state: 'working', sessionId: 's1', stateStartedAt: since } as AgentRow)

test('a design request from a day ago gives no Stop for a fresh, unrelated turn in the same terminal', () => {
  const now = Date.now()
  const run = { terminalId: 'ours', slug: 'landing', at: now - DAY }
  assert.equal(stopTarget([working('ours', now - 1000)], now, null, run, {}), null)
})

test('the turn that followed the request, or the one it was typed into, has Stop', () => {
  const now = Date.now()
  assert.equal(stopTarget([working('ours', now - 1000)], now, null, { terminalId: 'ours', slug: 'landing', at: now - 3000 }, {})?.terminalId, 'ours')
  assert.equal(stopTarget([working('ours', now - 60_000)], now, null, { terminalId: 'ours', slug: 'landing', at: now - 3000 }, {})?.terminalId, 'ours', 'already working when the request was typed')
})

test('followRun: the turn that followed is recorded and kept through a question, and retired when it ends', () => {
  const at = 1_000_000
  let run: Run | null = { terminalId: 't', slug: 'x', at }
  run = followRun(run, { terminalId: 't', state: 'done', since: at - 5000 }, at + 10)
  assert.ok(run, 'the turn before the request ending is not the request\'s turn ending')
  run = followRun(run!, { terminalId: 't', state: 'working', since: at + 500 }, at + 600)
  assert.deepEqual(run?.seen, { state: 'working', since: at + 500 })
  run = followRun(run!, { terminalId: 'other', state: 'done', since: at + 700 }, at + 700)
  assert.ok(run, 'another terminal says nothing about this run')
  run = followRun(run!, { terminalId: 't', state: 'waiting', since: at + 800 }, at + 800)
  run = followRun(run!, { terminalId: 't', state: 'working', since: at + 900 }, at + 900)
  assert.deepEqual(run?.seen, { state: 'working', since: at + 900 }, 'answering a question goes on with the same turn')
  assert.equal(followRun(run!, { terminalId: 't', state: 'done', since: at + 2000 }, at + 2000), null, 'the turn ended')
  assert.equal(followRun(run!, { terminalId: 't', state: 'working', since: at + 5000 }, at + 5000), null, 'another working spell without the end seen in between is not trusted')
  assert.equal(followRun({ terminalId: 't', slug: 'x', at }, { terminalId: 't', state: 'working', since: at + DAY }, at + DAY), null, 'a turn that began long after the request')
})

test('Stop goes away when the request\'s turn ends, and a later turn in the same terminal gets none', async () => {
  resetWorkspaceCache()
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  let listed = [{ terminalId: 'claude', title: 'Claude', agent: 'claude', state: 'done', stateStartedAt: Date.now() - 60_000, sessionId: 'sc', task: null }]
  const set = (state: string, since: number) => { listed = [{ ...listed[0]!, state, stateStartedAt: since }] }
  const host = mockHost({
    storage: { owned: { claude: { ws: 'w1', at: Date.now() } } } as never,
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [{ id: 'claude' }] },
      'agents.list': () => ({ agents: listed }),
      'terminal.sendText': { accepted: true },
      'notifications.show': { shown: true },
      'statusBar.update': {},
    },
  })
  const worker = await mountWorker(main, { host })
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'claude' })
  set('working', Date.now())
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).canStop, true, 'the request\'s turn')
  set('done', Date.now())
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).canStop, false)
  // Later on, the person uses the same agent for something else: it touches no design.
  set('working', Date.now() + 3_600_000)
  const later = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(later.drawing, null)
  assert.equal(later.canStop, false, 'an unrelated turn later')
  await assert.rejects(worker.request('dc.stop', { ws: 'w1' }), (e: any) => /\[agent_stop\]/.test(e.message))
  assert.deepEqual(escapes(host), [])
  await worker.deactivate()
})

test('Stop does not send when the agent\'s workspace never shows as focused before the wait runs out', async () => {
  markOwned('ours')
  const calls: string[] = []
  const host = {
    has: (method: string) => method === 'terminal.focus',
    async call(method: string) {
      calls.push(method)
      if (method === 'workspace.readContext') return { branch: 'm', displayName: 'x', terminals: [{ id: 'other' }] }
      if (method === 'terminal.focus') return { focused: true }
      return { accepted: true }
    },
  }
  assert.deepEqual(await stopAgent(host, [row('ours')], Date.now(), fail, quick), { stopped: false, blocked: true })
  assert.ok(!calls.includes('terminal.sendText'), 'no Escape into a workspace that is not shown')
})

test('the status keeps the design run (Claude, drawing, Stop) apart from the workspace\'s attention (Codex needs an answer)', async () => {
  const { root, worker, setState } = await stopWorker([
    { terminalId: 'codex', agent: 'codex', state: 'waiting', sessionId: 'sx' },
    { terminalId: 'claude', agent: 'claude', state: 'done', sessionId: 'sc' },
  ])
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', terminalId: 'claude' })
  setState('claude', 'working')
  writeFileSync(path.join(root, 'fishbone-design/minimal/a.html'), '<h1 data-dc-id="title">Changed by the agent</h1>')
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.slug, 'minimal')
  assert.equal(status.agent.state, 'needs-answer')
  assert.equal(status.agent.terminalId, 'codex', 'the workspace summary is still about who needs the person')
  assert.equal(status.run?.terminalId, 'claude')
  assert.equal(status.run?.name, 'Claude')
  assert.equal(status.canStop, true)
  assert.equal(status.banner.kind, 'needs-answer')
  assert.equal(status.banner.slug, null, 'Codex\'s question is not about the design Claude draws')
  await worker.deactivate()
})
