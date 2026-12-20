import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeBareRoot, makeRoot, workspaces } from '../tests/helpers.ts'
import { execFileSync } from 'node:child_process'
import { commentsPrompt, newDesignPrompt } from '../shared/prompts.ts'
import { addComment, deleteComment, initCanvas } from './store.ts'
import { CLI_ASSET } from './cli-asset.ts'
import * as main from './index.ts'
import { awaitingDesign, launch, parseRecorded, pickTarget, pointerLine, send, start, typing, writeRequest } from './agents.ts'
import { isOwned } from './owned.ts'
import { canStop } from './stop.ts'
import { resetWorkspaceCache } from './workspace.ts'
import type { AgentRow } from '../shared/protocol.ts'

const row = (over: Partial<AgentRow>): AgentRow => ({ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1', ...over })
const listed = (rows: AgentRow[]) => ({ agents: rows.map((r) => ({ ...r, stateStartedAt: 0 })) })

test('pickTarget never chooses a shell terminal', () => {
  assert.deepEqual(pickTarget([row({ agent: null }), row({ terminalId: null })], null), { kind: 'none' })
})

test('pickTarget prefers the recorded session over other agents', () => {
  const a = row({ terminalId: 'ta', sessionId: 'sa' })
  const b = row({ terminalId: 'tb', sessionId: 'sb' })
  assert.deepEqual(pickTarget([a, b], 'claude:sb'), { kind: 'one', row: b })
})

test('pickTarget picks a lone agent and asks when there are several', () => {
  const a = row({ terminalId: 'ta' })
  assert.deepEqual(pickTarget([a], null), { kind: 'one', row: a })
  assert.equal(pickTarget([a, row({ terminalId: 'tb' })], null).kind, 'choose')
})

test('writeRequest keeps the text exactly and returns a workspace-relative path', async () => {
  const root = makeRoot(['minimal'])
  const rel = await writeRequest(root, 'minimal', 'comments', 'Line one\nLine two', Date.UTC(2026, 10, 25, 9, 8, 7))
  assert.equal(rel, 'fishbone-design/minimal/.requests/20261125-090807-comments.md')
  assert.equal(readFileSync(path.join(root, rel), 'utf8'), 'Line one\nLine two\n')
  assert.equal(pointerLine(rel), 'Read fishbone-design/minimal/.requests/20261125-090807-comments.md and do what it asks.')
})

async function boot(root: string, results: Record<string, unknown>) {
  resetWorkspaceCache()
  // Unless a test says otherwise, the workspace is the focused one: Orca lists the agents' terminals as its own.
  const inFront = () => {
    const answer = results['agents.list']
    const agents = ((typeof answer === 'function' ? answer() : answer) as { agents?: AgentRow[] } | undefined)?.agents ?? []
    return { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: agents.map((agent) => ({ id: agent.terminalId })) }
  }
  const host = mockHost({ results: { ...workspaces({ w1: root }), 'workspace.readContext': inFront, 'terminal.sendText': { accepted: true }, ...results } })
  return { host, worker: await mountWorker(main, { host }) }
}

test('dc.send types one pointer line into the only agent', async () => {
  const root = makeRoot(['minimal'])
  const { host, worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9' })]) })
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix the title' })
  assert.equal(out.terminalId, 'term-9')
  const sent = host.callsOf('terminal.sendText') as any[]
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0], { terminalId: 'term-9', text: pointerLine(out.request), enter: true })
  assert.equal(readFileSync(path.join(root, out.request), 'utf8'), 'Fix the title\n')
  await worker.deactivate()
})

test('dc.send with several agents and no choice asks to choose', async () => {
  const { worker } = await boot(makeRoot(['minimal']), { 'agents.list': listed([row({ terminalId: 'a' }), row({ terminalId: 'b' })]) })
  await assert.rejects(
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' }),
    (e: any) => e.code === 'invalid_params' && /\[choose_agent\]/.test(e.message)
  )
  await worker.deactivate()
})

test('dc.send with no agent says so and types nothing', async () => {
  const { host, worker } = await boot(makeRoot(['minimal']), { 'agents.list': listed([]) })
  await assert.rejects(worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' }), (e: any) => e.code === 'invalid_params' && /\[no_agent\]/.test(e.message))
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('dc.send resumes the recorded session when it is not running', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-old' } }))
  let resumed = false
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(resumed ? [row({ terminalId: 'term-r', sessionId: 's-old' })] : [row({ terminalId: 'other', sessionId: 'x' })]),
    'agent.resume': () => { resumed = true; return { terminalId: 'term-r', started: true } }
  })
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' })
  assert.equal(out.terminalId, 'term-r')
  assert.deepEqual((host.callsOf('agent.resume') as any[])[0], { workspaceId: 'w1', agent: 'claude', sessionId: 's-old' })
  await worker.deactivate()
})

test('dc.start launches an agent with a pointer to the brief', async () => {
  const root = makeRoot([])
  let launched = false
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'new-t' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'new-t' } }
  })
  const out = await worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', kind: 'wireframe', agent: 'claude' })
  assert.ok(!out.cancelled)
  assert.equal(out.terminalId, 'new-t')
  const launch = (host.callsOf('agent.launch') as any[])[0]
  assert.equal(launch.agent, 'claude')
  assert.equal(launch.prompt, undefined)
  const typed = (host.callsOf('terminal.sendText') as any[])[0]
  assert.match(typed.text, /^Read fishbone-design\/\.requests\/\d{8}-\d{6}-new\.md and do what it asks\.$/)
  const file = typed.text.slice(5, typed.text.indexOf(' and do'))
  assert.match(readFileSync(path.join(root, file), 'utf8'), /A pricing page/)
  await worker.deactivate()
})

test('dc.start in a bare workspace root creates the canvas folder and writes the brief there (#71)', async () => {
  const root = makeBareRoot()
  let launched = false
  const { worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'new-t' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'new-t' } }
  })
  const out = await worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', kind: 'wireframe', agent: 'claude' })
  assert.ok(!out.cancelled)
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  assert.ok(readFileSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')).equals(readFileSync(CLI_ASSET as string)), 'the CLI is installed (T02)')
  await worker.deactivate()
})

test('cancelling the native picker does not write a design request or send terminal input', async () => {
  const root = makeRoot(['minimal'])
  const result = await launch({
    async call(method) {
      assert.equal(method, 'agent.launchWithPicker')
      return { cancelled: true }
    },
  }, {
    workspaceId: 'w1', root, slug: 'minimal', kind: 'comments', text: 'Move the heading', nativePicker: true,
  })
  assert.deepEqual(result, { cancelled: true })
  assert.equal(existsSync(path.join(root, 'fishbone-design/minimal/.requests')), false)
})

test('a confirmed native choice receives the brief in the selected terminal', async () => {
  const root = makeRoot([])
  const sent: unknown[] = []
  const result = await start({
    async call(method, params) {
      switch (method) {
        case 'agents.list':
          return listed([row({ terminalId: 'chosen', agent: 'codex' })])
        case 'agent.launchWithPicker':
          assert.equal(existsSync(path.join(root, 'fishbone-design/.requests')), false)
          return { cancelled: false, terminalId: 'chosen', agent: 'codex' }
        case 'terminal.sendText':
          sent.push(params)
          return { accepted: true }
        default:
          throw new Error(`Unexpected host call: ${method}`)
      }
    },
  }, { workspaceId: 'w1', root, text: 'A pricing page', nativePicker: true, agent: 'claude' })
  assert.ok(!result.cancelled)
  assert.equal(result.agent, 'codex')
  assert.match(readFileSync(path.join(root, result.request), 'utf8'), /A pricing page/)
  assert.deepEqual(sent, [{ terminalId: 'chosen', text: pointerLine(result.request), enter: true }])
})

test('dc.send without a design writes under fishbone-design/.requests', async () => {
  const root = makeRoot([])
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-1' })]) })
  const out = await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'A brief' })
  assert.match(out.request, /^fishbone-design\/\.requests\/\d{8}-\d{6}-new\.md$/)
  await worker.deactivate()
})

test('dc.launch starts an agent on a design request and records its session for the design', async () => {
  const root = makeRoot(['minimal'])
  let launched = false
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'L1', sessionId: 'sess-L' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'L1' } }
  })
  const out = await worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it', agent: 'claude' })
  assert.ok(!out.cancelled)
  assert.equal(out.terminalId, 'L1')
  // Orca's own launch-prompt delivery races the agent's start-up, so the prompt is typed once
  // the agent is listed, as dc.send does.
  assert.equal((host.callsOf('agent.launch') as any[])[0].prompt, undefined)
  const typed = host.callsOf('terminal.sendText') as any[]
  assert.equal(typed.length, 1)
  assert.match(typed[0].text, /^Read fishbone-design\/minimal\/\.requests\/.+-comments\.md and do what it asks\.$/)
  assert.equal(typed[0].terminalId, 'L1')
  const end = Date.now() + 3000
  let agents: Record<string, string> = {}
  while (Date.now() < end) {
    try { agents = JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8')).agents ?? {} } catch {}
    if (agents.minimal) break
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.equal(agents.minimal, 'claude:sess-L')
  await worker.deactivate()
})

test('dc.launch retries typing while the new agent still refuses input', async () => {
  const root = makeRoot(['minimal'])
  let launched = false
  let tries = 0
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'L2', sessionId: 's2' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'L2' } },
    'terminal.sendText': () => { tries++; if (tries < 3) throw hostError('consent_required', 'plugin is not enabled with current consent'); return { accepted: true } }
  })
  const out = await worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', agent: 'claude' })
  assert.ok(!out.cancelled)
  assert.equal(out.terminalId, 'L2')
  assert.equal(tries, 3)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await worker.deactivate()
})

test('dc.launch records the session once Orca reports it, after the launch returns', async () => {
  const root = makeRoot(['minimal'])
  let launched = false
  let listings = 0
  const { worker } = await boot(root, {
    'agents.list': () => {
      if (!launched) return listed([])
      listings++
      return listed([row({ terminalId: 'L3', sessionId: listings < 4 ? null as any : 'late-session' })])
    },
    'agent.launch': () => { launched = true; return { terminalId: 'L3' } }
  })
  await worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', agent: 'claude' })
  const end = Date.now() + 8000
  let agents: Record<string, string> = {}
  while (Date.now() < end && !agents.minimal) {
    try { agents = JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8')).agents ?? {} } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.equal(agents.minimal, 'claude:late-session')
  await worker.deactivate()
})

test('in a workspace opened at fishbone-design/, the pointer and CLI are relative to fishbone-design/', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"x"}')
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces({ wd: path.join(root, 'fishbone-design') }), 'workspace.readContext': { workspaceId: 'wd', branch: 'main', displayName: 'x', terminals: [{ id: 'T' }] }, 'terminal.sendText': { accepted: true }, 'agents.list': listed([row({ terminalId: 'T' })]) } })
  const worker = await mountWorker(main, { host })
  const out = await worker.request('dc.send', { ws: 'wd', slug: 'minimal', kind: 'comments', text: 'Then run: node fishbone-design/.canvas/dc.mjs resolve minimal 1 "<what you changed>"' })
  const typed = (host.callsOf('terminal.sendText') as any[])[0].text
  assert.match(typed, /^Read minimal\/\.requests\/.+-comments\.md and do what it asks\.$/)
  assert.match(readFileSync(path.join(root, out.request), 'utf8'), /node \.canvas\/dc\.mjs resolve minimal 1/)
  await worker.deactivate()
})

test('a resumed session gets its pointer only once it accepts input', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-old' } }))
  let resumed = false
  let tries = 0
  const { worker } = await boot(root, {
    'agents.list': () => listed(resumed ? [row({ terminalId: 'R', sessionId: 's-old' })] : []),
    'agent.resume': () => { resumed = true; return { terminalId: 'R', started: true } },
    'terminal.sendText': () => { tries++; if (tries < 2) throw hostError('consent_required', 'not yet'); return { accepted: true } }
  })
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' })
  assert.equal(out.terminalId, 'R')
  assert.equal(tries, 2)
  await worker.deactivate()
})

// ---- Delivery counts only when Orca accepts the text (review C2) ----

const refusedFast = () => { typing.retryMs = 5; typing.waitMs = 60 }
const typingDefaults = { ...typing }
const restoreTyping = () => Object.assign(typing, typingDefaults)
const notAccepted = (e: any) => e.code === 'action_failed' && /\[input_not_accepted\]/.test(e.message) && /\.requests\//.test(e.message)
const requestsIn = (root: string) => {
  const dir = path.join(root, 'fishbone-design/minimal/.requests')
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.md')) : []
}

for (const answer of ['refused', 'thrown'] as const) {
  const sendText = () => { if (answer === 'thrown') throw hostError('not_permitted', 'no'); return { accepted: false } }

  test(`a running agent that ${answer} the pointer fails the send and keeps the request`, async () => {
    const root = makeRoot(['minimal'])
    const { host, worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9' })]), 'terminal.sendText': sendText })
    await assert.rejects(worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix the title' }), notAccepted)
    assert.equal(host.callsOf('terminal.sendText').length, 1)
    assert.equal(requestsIn(root).length, 1)
    await worker.deactivate()
  })

  test(`a launched agent that keeps ${answer === 'refused' ? 'refusing' : 'throwing on'} the pointer fails the launch and keeps the request`, async () => {
    refusedFast()
    try {
      const root = makeRoot(['minimal'])
      let launched = false
      const { worker } = await boot(root, {
        'agents.list': () => listed(launched ? [row({ terminalId: 'L9', sessionId: 's9' })] : []),
        'agent.launch': () => { launched = true; return { terminalId: 'L9' } },
        'terminal.sendText': sendText
      })
      await assert.rejects(worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', agent: 'claude' }), notAccepted)
      assert.equal(requestsIn(root).length, 1)
      await worker.deactivate()
    } finally { restoreTyping() }
  })

  test(`a resumed agent that keeps ${answer === 'refused' ? 'refusing' : 'throwing on'} the pointer fails the send and keeps the request`, async () => {
    refusedFast()
    try {
      const root = makeRoot(['minimal'])
      writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-old' } }))
      let resumed = false
      const { worker } = await boot(root, {
        'agents.list': () => listed(resumed ? [row({ terminalId: 'R', sessionId: 's-old' })] : []),
        'agent.resume': () => { resumed = true; return { terminalId: 'R', started: true } },
        'terminal.sendText': sendText
      })
      await assert.rejects(worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' }), notAccepted)
      assert.equal(requestsIn(root).length, 1)
      await worker.deactivate()
    } finally { restoreTyping() }
  })
}

test('a launched agent that refuses the pointer for a moment gets it once it accepts', async () => {
  refusedFast()
  try {
    const root = makeRoot(['minimal'])
    let launched = false
    let tries = 0
    const { worker } = await boot(root, {
      'agents.list': () => listed(launched ? [row({ terminalId: 'L4', sessionId: 's4' })] : []),
      'agent.launch': () => { launched = true; return { terminalId: 'L4' } },
      'terminal.sendText': () => ({ accepted: ++tries >= 3 })
    })
    const out = await worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', agent: 'claude' })
    assert.ok(!out.cancelled)
    assert.equal(tries, 3)
    await worker.deactivate()
  } finally { restoreTyping() }
})

test('a resumed agent that refuses the pointer for a moment gets it once it accepts', async () => {
  refusedFast()
  try {
    const root = makeRoot(['minimal'])
    writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-old' } }))
    let resumed = false
    let tries = 0
    const { worker } = await boot(root, {
      'agents.list': () => listed(resumed ? [row({ terminalId: 'R', sessionId: 's-old' })] : []),
      'agent.resume': () => { resumed = true; return { terminalId: 'R', started: true } },
      'terminal.sendText': () => ({ accepted: ++tries >= 2 })
    })
    const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' })
    assert.equal(out.terminalId, 'R')
    assert.equal(tries, 2)
    await worker.deactivate()
  } finally { restoreTyping() }
})

test('a brief the started agent never accepts fails the start and keeps the request', async () => {
  refusedFast()
  try {
    const root = makeRoot([])
    let launched = false
    const { worker } = await boot(root, {
      'agents.list': () => listed(launched ? [row({ terminalId: 'N' })] : []),
      'agent.launch': () => { launched = true; return { terminalId: 'N' } },
      'terminal.sendText': { accepted: false }
    })
    await assert.rejects(worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', agent: 'claude' }), notAccepted)
    assert.equal(readdirSync(path.join(root, 'fishbone-design/.requests')).filter((name) => name.endsWith('.md')).length, 1)
    await worker.deactivate()
  } finally { restoreTyping() }
})

test('two requests written in the same moment get their own files and keep their own text (review C5)', async () => {
  const root = makeRoot(['minimal'])
  const at = Date.UTC(2026, 10, 25, 9, 8, 7, 500)
  const rels = await Promise.all(['first', 'second', 'third'].map((text) => writeRequest(root, 'minimal', 'fix', text, at)))
  assert.equal(new Set(rels).size, 3)
  assert.deepEqual(rels.map((rel) => readFileSync(path.join(root, rel), 'utf8')).sort(), ['first\n', 'second\n', 'third\n'])
  assert.ok(rels.includes('fishbone-design/minimal/.requests/20261125-090807-fix.md'))
  for (const rel of rels) assert.match(path.basename(rel), /^20261125-090807-fix(-\d+)?\.md$/)
})

// ---- A request resolves the comments it sent, not whichever comment has that number now (review C7) ----

const pin = { artboardId: 'a', dcId: 'title', path: 'h1', tag: 'h1', text: 'T', html: '<h1>', rect: { x: 0, y: 0, width: 1, height: 1 } }
const cli = (root: string, args: string[]) => {
  try {
    execFileSync(process.execPath, [path.resolve('assets/dc.mjs'), ...args], { cwd: root, encoding: 'utf8' })
    return 0
  } catch (error: any) {
    return error.status as number
  }
}
const commentsOf = (root: string) => JSON.parse(readFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), 'utf8')).comments as any[]

async function sendComments(root: string, numbers: number[]) {
  const manifest = JSON.parse(readFileSync(path.join(root, 'fishbone-design/minimal/design.json'), 'utf8'))
  const sent = commentsOf(root).filter((c) => numbers.includes(c.number))
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9' })]) })
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: commentsPrompt('minimal', manifest, sent) })
  await worker.deactivate()
}

/** The resolve line a request asks its agent to run, run as the agent would: by a shell in the workspace. */
function runResolveLine(root: string, request: string): { code: number; out: any } {
  const line = readFileSync(path.join(root, request), 'utf8').split('\n').find((text) => text.startsWith('node ') && text.includes(' resolve '))
  assert.ok(line, 'the request has a resolve line')
  try {
    return { code: 0, out: JSON.parse(execFileSync('sh', ['-c', line!], { cwd: root, encoding: 'utf8' })) }
  } catch (error: any) {
    return { code: error.status, out: JSON.parse(error.stdout) }
  }
}

async function sendTo(root: string, terminalId: string, ids: string[]): Promise<string> {
  const manifest = JSON.parse(readFileSync(path.join(root, 'fishbone-design/minimal/design.json'), 'utf8'))
  const batch = commentsOf(root).filter((c) => ids.includes(c.id))
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-a', sessionId: 'sa' }), row({ terminalId: 'term-b', sessionId: 'sb' })]) })
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: commentsPrompt('minimal', manifest, batch), terminalId })
  await worker.deactivate()
  return out.request
}

test('an old request resolves only the comment it carried, never the one that replaced it (review N4)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root, CLI_ASSET as string)
  // #1 goes to agent A and is deleted; a new comment goes to agent B. Then A runs its resolve line.
  const old = await addComment(root, 'minimal', 'Make it blue', pin, 1)
  const forA = await sendTo(root, 'term-a', [old.id])
  await deleteComment(root, 'minimal', old.id)
  const fresh = await addComment(root, 'minimal', 'Make it red', pin, 2)
  const forB = await sendTo(root, 'term-b', [fresh.id])
  const a = runResolveLine(root, forA)
  assert.equal(a.code, 2)
  assert.match(a.out.error, /No such comments/)
  assert.notEqual(commentsOf(root).find((c) => c.id === fresh.id).status, 'resolved', 'B’s comment is not resolved by A')
  const b = runResolveLine(root, forB)
  assert.equal(b.code, 0)
  assert.equal(commentsOf(root).find((c) => c.id === fresh.id).status, 'resolved')
})

test('a request records the comments it carried, even when a pin changes before it is filed (review N4)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root, CLI_ASSET as string)
  const old = await addComment(root, 'minimal', 'Make it blue', pin, 1)
  const manifest = JSON.parse(readFileSync(path.join(root, 'fishbone-design/minimal/design.json'), 'utf8'))
  const text = commentsPrompt('minimal', manifest, commentsOf(root).filter((c) => c.id === old.id))
  // Between the prompt being made and the request being filed, the comment goes and another comes.
  await deleteComment(root, 'minimal', old.id)
  await addComment(root, 'minimal', 'Something else', pin, 2)
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-a' })]) })
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text })
  await worker.deactivate()
  const ids = JSON.parse(readFileSync(path.join(root, out.request.replace(/\.md$/, '.ids.json')), 'utf8'))
  assert.deepEqual(ids.comments, { 1: old.id })
})

test('a pin number that older requests sent as two different comments is refused, and says how to resolve (review N4)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root, CLI_ASSET as string)
  // As an older version numbered pins: #1 deleted, and the next comment took #1 again; both were sent by number.
  const first = await addComment(root, 'minimal', 'Make it blue', pin, 1)
  const requests = path.join(root, 'fishbone-design/minimal/.requests')
  mkdirSync(requests, { recursive: true })
  writeFileSync(path.join(requests, '20260101-000000-comments.ids.json'), JSON.stringify({ version: 1, comments: { 1: first.id } }))
  await deleteComment(root, 'minimal', first.id)
  const file = path.join(root, 'fishbone-design/minimal/comments.json')
  const json = JSON.parse(readFileSync(file, 'utf8'))
  json.comments.push({ id: 'c-replacement1', number: 1, body: 'Make it red', status: 'sent', createdAt: 2, anchor: pin })
  writeFileSync(file, JSON.stringify(json))
  writeFileSync(path.join(requests, '20260101-000100-comments.ids.json'), JSON.stringify({ version: 1, comments: { 1: 'c-replacement1' } }))
  let out: any
  try {
    execFileSync(process.execPath, [path.resolve('assets/dc.mjs'), 'resolve', 'minimal', '1', 'Made it blue'], { cwd: root, encoding: 'utf8' })
  } catch (error: any) {
    assert.equal(error.status, 2)
    out = JSON.parse(error.stdout)
  }
  assert.ok(out, 'the CLI refuses')
  assert.match(out.error, /#1/)
  assert.match(out.error, /\bid\b/)
  assert.equal(commentsOf(root).find((c) => c.id === 'c-replacement1').status, 'sent')
})

test('a pin number from a request resolves the comment that request sent', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root, CLI_ASSET as string)
  const one = await addComment(root, 'minimal', 'First', pin, 1)
  const two = await addComment(root, 'minimal', 'Second', pin, 2)
  await sendComments(root, [1, 2])
  assert.equal(cli(root, ['resolve', 'minimal', '2', 'Done two', '#1', 'Done one']), 0)
  const after = commentsOf(root)
  assert.equal(after.find((c) => c.id === one.id).resolution, 'Done one')
  assert.equal(after.find((c) => c.id === two.id).resolution, 'Done two')
})

test('a pin number no request sent still resolves the comment with that number', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root, CLI_ASSET as string)
  const one = await addComment(root, 'minimal', 'Found by reading', pin, 1)
  assert.equal(cli(root, ['resolve', 'minimal', '1', 'Done']), 0)
  assert.equal(commentsOf(root).find((c) => c.id === one.id).status, 'resolved')
})

// ---- Typing into one terminal, one line at a time (live check finding A) ----

test('two requests sent at once to one agent are typed one after the other, each with its own Enter', async () => {
  const root = makeRoot(['minimal'])
  // What Orca does with sendText, as the PTY sees it: the text, a moment later its Enter.
  const pty: string[] = []
  let typing = 0
  let overlapped = false
  const { worker } = await boot(root, {
    'agents.list': listed([row({ terminalId: 'term-9' })]),
    'terminal.sendText': async (params: any) => {
      if (typing++ > 0) overlapped = true
      pty.push(params.text)
      await new Promise((resolve) => setTimeout(resolve, 40))
      if (params.enter) pty.push('<Enter>')
      typing--
      return { accepted: true }
    },
  })
  const [a, b] = await Promise.all([
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'First' }),
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Second' }),
  ])
  assert.equal(overlapped, false, 'the second line is not typed while the first is')
  // Which request reaches the terminal first is a race; each line is whole and has its own Enter.
  const lines = [pointerLine(a.request), pointerLine(b.request)]
  assert.equal(pty.length, 4)
  assert.deepEqual([pty[1], pty[3]], ['<Enter>', '<Enter>'])
  assert.deepEqual([pty[0], pty[2]].sort(), [...lines].sort())
  await worker.deactivate()
})

test('a line that Orca refuses does not hold up the next one for that terminal', async () => {
  const root = makeRoot(['minimal'])
  let calls = 0
  const { worker } = await boot(root, {
    'agents.list': listed([row({ terminalId: 'term-9' })]),
    'terminal.sendText': () => (++calls === 1 ? { accepted: false } : { accepted: true }),
  })
  const outcomes = await Promise.allSettled([
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'First' }),
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Second' }),
  ])
  assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(calls, 2)
  await worker.deactivate()
})

// ---- Send reaches an agent in another workspace (RR2-4; Orca 1.4.287 types only into the focused workspace) ----

/** A host where terminal `term-9` is in a workspace that is in front only once terminal.focus has run (when it works). */
function awayHost(options: { focusWorks?: boolean; focusAnswer?: boolean; infront?: boolean } = {}) {
  let infront = options.infront === true
  const order: string[] = []
  const results = {
    'agents.list': listed([row({ terminalId: 'term-9' })]),
    'workspace.readContext': () => ({ workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: infront ? [{ id: 'term-9' }] : [{ id: 'elsewhere' }] }),
    'terminal.focus': () => {
      order.push('focus')
      if (options.focusWorks !== false) infront = true
      return { focused: options.focusAnswer ?? options.focusWorks !== false }
    },
    'terminal.sendText': () => {
      order.push('sendText')
      // As Orca 1.4.287 does for a terminal outside the focused workspace.
      if (!infront) throw hostError('invalid_request', 'terminal is outside the active worktree')
      return { accepted: true }
    },
  }
  return { results, order }
}
const notInFront = (e: any) => e.code === 'action_failed' && /\[workspace_not_focused\]/.test(e.message) && /\.requests\//.test(e.message)
const quickFocus = () => { typing.focusWait = { stepMs: 1, maxMs: 30 } }

test('RR2-4: a send to an agent in an unfocused workspace brings that workspace to the front first, then types once', async () => {
  quickFocus()
  try {
    const root = makeRoot(['minimal'])
    const { results, order } = awayHost()
    const { worker } = await boot(root, results)
    const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it' })
    assert.equal(out.terminalId, 'term-9')
    assert.deepEqual(order, ['focus', 'sendText'])
    await worker.deactivate()
  } finally { restoreTyping() }
})

test('RR2-4: a send to an agent in the focused workspace does not switch anything', async () => {
  const root = makeRoot(['minimal'])
  const { results, order } = awayHost({ infront: true })
  const { worker } = await boot(root, results)
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it' })
  assert.deepEqual(order, ['sendText'])
  await worker.deactivate()
})

for (const [name, options] of [
  ['Orca does not switch (focused: false)', { focusWorks: false, focusAnswer: false }],
  ['the workspace never shows as focused before the wait ends', { focusWorks: false, focusAnswer: true }],
] as const) {
  test(`RR2-4: when ${name}, the send says so, types nothing, and keeps the request`, async () => {
    quickFocus()
    try {
      const root = makeRoot(['minimal'])
      const { results, order } = awayHost(options)
      const { worker } = await boot(root, results)
      await assert.rejects(worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix it' }), notInFront)
      assert.ok(!order.includes('sendText'), 'nothing was typed into a workspace that is not in front')
      assert.equal(requestsIn(root).length, 1, 'the request file is kept')
      await worker.deactivate()
    } finally { restoreTyping() }
  })
}

test('RR2-4: on a host with no terminal.focus the text is still tried once, and Orca\'s refusal is reported, never success', async () => {
  const root = makeRoot(['minimal'])
  const { results, order } = awayHost()
  const host = {
    has: () => false,
    async call(method: string, params?: unknown): Promise<unknown> {
      const answer = (results as Record<string, unknown>)[method]
      if (answer === undefined) throw new Error('unexpected ' + method)
      return typeof answer === 'function' ? answer(params) : answer
    },
  }
  await assert.rejects(send(host, { workspaceId: 'w1', root, slug: 'minimal', kind: 'comments', text: 'Fix it' }), (e: any) => /\[input_not_accepted\]/.test(e.message))
  assert.deepEqual(order, ['sendText'])
})

test('RR2-4: a launched agent that Orca will not bring to the front is reported blocked too', async () => {
  quickFocus()
  refusedFast()
  try {
    const root = makeRoot(['minimal'])
    let launched = false
    const { results, order } = awayHost({ focusWorks: false })
    const { worker } = await boot(root, { ...results, 'agents.list': () => listed(launched ? [row({ terminalId: 'term-9' })] : []), 'agent.launch': () => { launched = true; return { terminalId: 'term-9' } } })
    await assert.rejects(worker.request('dc.launch', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', agent: 'claude' }), notInFront)
    assert.ok(!order.includes('sendText'))
    await worker.deactivate()
  } finally { restoreTyping() }
})

// ---- Which agent created a design (review C8) ----

const designJson = JSON.stringify({ title: 'Made', kind: 'other', artboards: [{ id: 'a', title: 'A', width: 390 }] })
const recorded = (root: string) => {
  try { return JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8')).agents ?? {} } catch { return {} }
}

/** What an agent does with a new-design request: runs the create command it gives, with its own slug, by a shell. */
function createAsAgent(root: string, request: string, slug: string, { dropFlags = false } = {}) {
  const text = readFileSync(path.join(root, request), 'utf8')
  const command = /`(node \S+ create <slug> '<json>'[^`]*)`/.exec(text)?.[1]
  assert.ok(command, 'the request gives the create command')
  let line = command!.replace('<slug>', slug).replace("'<json>'", `'${designJson}'`)
  if (dropFlags) line = line.replace(/ --\S+ \S+/g, '')
  execFileSync('sh', ['-c', line], { cwd: root, encoding: 'utf8' })
}

async function waitFor(check: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50))
}

const requestOf = (host: any, terminalId: string) => {
  const typed = (host.callsOf('terminal.sendText') as any[]).find((call) => call.terminalId === terminalId)
  return typed.text.slice(5, typed.text.indexOf(' and do'))
}

test('two agents started at once in one workspace each get the design they created (review C8)', async () => {
  const root = makeRoot([])
  const launched: string[] = []
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched.map((t) => row({ terminalId: t, sessionId: `s-${t}` }))),
    'agent.launch': () => { const t = launched.length ? 'tb' : 'ta'; launched.push(t); return { terminalId: t } },
  })
  await Promise.all([
    worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', agent: 'claude' }),
    worker.request('dc.start', { ws: 'w1', brief: 'A login screen', agent: 'claude' }),
  ])
  // Both create their design after both starts, so each sees the other's new folder too.
  createAsAgent(root, requestOf(host, 'tb'), 'login')
  createAsAgent(root, requestOf(host, 'ta'), 'pricing')
  await waitFor(() => Object.keys(recorded(root)).length === 2)
  await new Promise((resolve) => setTimeout(resolve, 800))
  assert.deepEqual(recorded(root), { pricing: 'claude:s-ta', login: 'claude:s-tb' })
  await worker.deactivate()
})

test('a brief sent to an agent that is already running records the design it creates (review C8)', async () => {
  const root = makeRoot([])
  await initCanvas(root, CLI_ASSET as string)
  const { host, worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9', sessionId: 's-run' })]) })
  await worker.request('dc.send', { ws: 'w1', kind: 'new', text: newDesignPrompt('A landing page') })
  createAsAgent(root, requestOf(host, 'term-9'), 'landing')
  await waitFor(() => 'landing' in recorded(root))
  assert.deepEqual(recorded(root), { landing: 'claude:s-run' })
  await worker.deactivate()
})

test('a design made without the request’s mark is not claimed when two agents could have made it (review C8)', async () => {
  const root = makeRoot([])
  const launched: string[] = []
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched.map((t) => row({ terminalId: t, sessionId: `s-${t}` }))),
    'agent.launch': () => { const t = launched.length ? 'tb' : 'ta'; launched.push(t); return { terminalId: t } },
  })
  await Promise.all([
    worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', agent: 'claude' }),
    worker.request('dc.start', { ws: 'w1', brief: 'A login screen', agent: 'claude' }),
  ])
  createAsAgent(root, requestOf(host, 'ta'), 'unmarked', { dropFlags: true })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.deepEqual(recorded(root), {})
  await worker.deactivate()
})

test('with one agent started, a design it made without the mark is still recorded as its own', async () => {
  const root = makeRoot([])
  let launched = false
  const { host, worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'ta', sessionId: 's-ta' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'ta' } },
  })
  await worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', agent: 'claude' })
  createAsAgent(root, requestOf(host, 'ta'), 'pricing', { dropFlags: true })
  await waitFor(() => 'pricing' in recorded(root))
  assert.deepEqual(recorded(root), { pricing: 'claude:s-ta' })
  await worker.deactivate()
})

// ---- RR2-6: an unmarked design is never guessed onto a request when that is uncertain ----

/** A design made by the CLI without a request's mark, as another agent or person would. */
function createUnmarked(root: string, slug: string) {
  execFileSync(process.execPath, [path.resolve('assets/dc.mjs'), 'create', slug, designJson], { cwd: root, encoding: 'utf8' })
}

test('RR2-6: a new-design brief that was not delivered waits for no design, and claims none made later', async () => {
  refusedFast()
  const root = makeRoot([])
  await initCanvas(root, CLI_ASSET as string)
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9', sessionId: 's-run' })]), 'terminal.sendText': { accepted: false } })
  try {
    await assert.rejects(worker.request('dc.send', { ws: 'w1', kind: 'new', text: newDesignPrompt('A landing page') }), notAccepted)
    assert.equal(awaitingDesign('w1'), false, 'no request is left waiting for a design')
    createUnmarked(root, 'unrelated')
    await new Promise((resolve) => setTimeout(resolve, 2500))
    assert.deepEqual(recorded(root), {})
  } finally {
    restoreTyping()
    await worker.deactivate()
  }
})

test('RR2-6: an agent started on a brief it never accepted claims no design made later', async () => {
  refusedFast()
  const root = makeRoot([])
  let launched = false
  const { worker } = await boot(root, {
    'agents.list': () => listed(launched ? [row({ terminalId: 'N', sessionId: 's-n' })] : []),
    'agent.launch': () => { launched = true; return { terminalId: 'N' } },
    'terminal.sendText': { accepted: false },
  })
  try {
    await assert.rejects(worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', agent: 'claude' }), notAccepted)
    assert.equal(awaitingDesign('w1'), false)
    createUnmarked(root, 'unrelated')
    await new Promise((resolve) => setTimeout(resolve, 2500))
    assert.deepEqual(recorded(root), {})
  } finally {
    restoreTyping()
    await worker.deactivate()
  }
})

test('RR2-6: with two new designs and neither marked, neither is guessed onto the one waiting request', async () => {
  const root = makeRoot([])
  await initCanvas(root, CLI_ASSET as string)
  const { worker } = await boot(root, { 'agents.list': listed([row({ terminalId: 'term-9', sessionId: 's-run' })]) })
  try {
    await worker.request('dc.send', { ws: 'w1', kind: 'new', text: newDesignPrompt('A landing page') })
    // Both appear before the worker looks again: this process is blocked while they are made.
    createUnmarked(root, 'one')
    createUnmarked(root, 'two')
    await new Promise((resolve) => setTimeout(resolve, 2500))
    assert.deepEqual(recorded(root), {})
    assert.equal(awaitingDesign('w1'), true, 'the request still waits for the design it marks')
  } finally {
    await worker.deactivate()
  }
})

test('parseRecorded takes only a known agent kind and a plain session id (T06)', () => {
  assert.deepEqual(parseRecorded('claude:s-old'), { agent: 'claude', sessionId: 's-old' })
  assert.deepEqual(parseRecorded('codex:3f2a9c1e-7b40-4d8e-9a61-0c2b5e8f1d27'), { agent: 'codex', sessionId: '3f2a9c1e-7b40-4d8e-9a61-0c2b5e8f1d27' })
  for (const bad of ['claude:S1; echo pwned', 'claude:$(id)', 'claude:a b', 'claude:`id`', 'claude:a|b', 'claude:', 'claude:-x', 'nope:s1', 'claude:' + 'x'.repeat(200)]) {
    assert.equal(parseRecorded(bad), null, bad)
  }
})

test('a recorded session with shell characters never reaches agent.resume (T06)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:S1; echo pwned' } }))
  const { host, worker } = await boot(root, { 'agents.list': listed([]), 'agent.resume': { terminalId: 'term-x', started: true } })
  await assert.rejects(
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' }),
    (e: any) => e.code === 'invalid_params' && /\[no_agent\]/.test(e.message)
  )
  assert.equal(host.callsOf('agent.resume').length, 0)
  await worker.deactivate()
})

test('a session that is running elsewhere is not marked as ours, and the send fails at once (T06)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-busy' } }))
  const { host, worker } = await boot(root, { 'agents.list': listed([]), 'agent.resume': { terminalId: 'term-busy', started: false } })
  const began = Date.now()
  await assert.rejects(
    worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' }),
    (e: any) => e.code === 'action_failed' && /running elsewhere/.test(e.message)
  )
  assert.ok(Date.now() - began < 5_000, 'the send waited for an agent this plugin never started')
  assert.equal(isOwned('term-busy'), false)
  assert.equal(canStop(host as any, 'term-busy', 'claude'), false)
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})
