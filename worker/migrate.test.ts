// Canvases under an older name (orcanvas/, design/) move to fishbone-design/ only when the person opens or
// creates one, and only when that is safe (review C3).
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { designRoot } from './paths.ts'
import { initCanvas, listSlugs } from './store.ts'
import { resetWorkspaceCache } from './workspace.ts'

/** A workspace whose canvas (with the minimal design) is under `name`/. */
async function legacy(name: string): Promise<string> {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  renameSync(path.join(root, 'fishbone-design'), path.join(root, name))
  return root
}

async function boot(map: Record<string, string>, focused: string, agents: (params: any) => any[] = () => []) {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces(map),
      'workspace.readContext': () => ({ workspaceId: focused, branch: 'main', displayName: 'x', terminals: agents({}).map((row: any) => ({ id: row.terminalId })) }),
      'workspace.open': { opened: true },
      'editor.open': { opened: true },
      'statusBar.update': {},
      'agents.list': (params: any) => ({ agents: agents(params).map((row) => ({ title: 'Claude', agent: 'claude', sessionId: 's1', stateStartedAt: 0, ...row })) }),
      'terminal.sendText': { accepted: true },
    },
  })
  return { host, worker: await mountWorker(main, { host }) }
}

test('looking up, listing and watching a canvas under an older name never moves it', async () => {
  const a = await legacy('orcanvas')
  const b = await legacy('design')
  assert.equal(designRoot(a), path.join(a, 'orcanvas'))
  const { worker } = await boot({ wa: a, wb: b }, 'wa')
  await worker.request('dc.context', { ws: 'wa' })
  await worker.request('dc.list', { ws: 'wa' })
  await worker.request('dc.watch', { ws: 'wb' })
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d: any) => `${d.ws}/${d.slug}`).sort(), ['wa/minimal', 'wb/minimal'])
  assert.ok(existsSync(path.join(a, 'orcanvas/minimal/design.json')))
  assert.ok(existsSync(path.join(b, 'design/minimal/design.json')))
  assert.ok(!existsSync(path.join(a, 'fishbone-design')) && !existsSync(path.join(b, 'fishbone-design')))
  await worker.deactivate()
})

for (const name of ['orcanvas', 'design']) {
  test(`Open canvas moves a canvas that is only canvas material from ${name}/ to fishbone-design/`, async () => {
    const root = await legacy(name)
    mkdirSync(path.join(root, name, '.trash'))
    const { host, worker } = await boot({ w1: root }, 'w1')
    await worker.command('fishbone-design.openCanvas')
    assert.ok(!existsSync(path.join(root, name)))
    assert.ok(existsSync(path.join(root, 'fishbone-design/minimal/design.json')))
    assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'fishbone-design/canvas.design.json' })
    await worker.deactivate()
  })
}

test('an orcanvas/ that holds other files stays where it is and is used in place, like design/ (review N6)', async () => {
  const root = await legacy('orcanvas')
  writeFileSync(path.join(root, 'orcanvas/notes.txt'), 'mine')
  const { host, worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.newDesign')
  assert.equal(readFileSync(path.join(root, 'orcanvas/notes.txt'), 'utf8'), 'mine')
  assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'orcanvas/canvas.design.json' })
  await worker.deactivate()
})

test('a design/ that holds other project files stays where it is and is used in place', async () => {
  const root = await legacy('design')
  writeFileSync(path.join(root, 'design/logo.svg'), '<svg/>')
  const { host, worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'design/logo.svg')))
  assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'design/canvas.design.json' })
  assert.deepEqual(await listSlugs(root), ['minimal'])
  await worker.deactivate()
})

test('a design/ whose README.md someone else wrote stays where it is', async () => {
  const root = await legacy('design')
  writeFileSync(path.join(root, 'design/README.md'), '# Our product designs\n')
  const { worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'design/canvas.design.json')))
  await worker.deactivate()
})

test('nothing moves when the workspace is the older canvas folder itself', async () => {
  const root = await legacy('orcanvas')
  const { host, worker } = await boot({ wo: path.join(root, 'orcanvas') }, 'wo')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'orcanvas/canvas.design.json')))
  assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'wo', path: 'canvas.design.json' })
  await worker.deactivate()
})

test('opening an older canvas.design.json moves that workspace’s canvas, and no other workspace’s', async () => {
  const a = await legacy('orcanvas')
  const b = await legacy('orcanvas')
  writeFileSync(path.join(a, 'orcanvas/canvas.design.json'), '{"version":1,"id":"aaaa"}')
  writeFileSync(path.join(b, 'orcanvas/canvas.design.json'), '{"version":1,"id":"bbbb"}')
  const { worker } = await boot({ wa: a, wb: b }, 'wa')
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"aaaa"}' }), { ws: 'wa' })
  assert.ok(existsSync(path.join(a, 'fishbone-design/canvas.design.json')))
  assert.ok(existsSync(path.join(b, 'orcanvas/canvas.design.json')))
  await worker.deactivate()
})

test('a fishbone-design/ that is not a canvas does not hide an older canvas, and nothing moves', async () => {
  const root = await legacy('design')
  mkdirSync(path.join(root, 'fishbone-design'))
  writeFileSync(path.join(root, 'fishbone-design/other.txt'), 'x')
  const { worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'design/canvas.design.json')))
  assert.deepEqual(await listSlugs(root), ['minimal'])
  const list = await worker.request('dc.list', { ws: 'w1' })
  assert.deepEqual(list.designs.map((d: any) => d.slug), ['minimal'])
  await worker.deactivate()
  rmSync(root, { recursive: true, force: true })
})

test('with a canvas in both folders, an empty fishbone-design/ gives way to the older canvas that has designs', async () => {
  const root = await legacy('design')
  mkdirSync(path.join(root, 'fishbone-design'))
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"new1"}')
  assert.equal(designRoot(root), path.join(root, 'design'))
  const { worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'design/minimal/design.json')))
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d: any) => d.slug), ['minimal'])
  assert.equal(home.workspaces[0].olderCanvas ?? null, null)
  await worker.deactivate()
})

test('with designs in both folders, fishbone-design/ is listed and the home says how many are still in the older one', async () => {
  const root = await legacy('orcanvas')
  mkdirSync(path.join(root, 'orcanvas/second'))
  writeFileSync(path.join(root, 'orcanvas/second/design.json'), readFileSync(path.join(root, 'orcanvas/minimal/design.json')))
  mkdirSync(path.join(root, 'fishbone-design'))
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"new1"}')
  mkdirSync(path.join(root, 'fishbone-design/fresh'))
  writeFileSync(path.join(root, 'fishbone-design/fresh/design.json'), readFileSync(path.join(root, 'orcanvas/minimal/design.json')))
  assert.equal(designRoot(root), path.join(root, 'fishbone-design'))
  const { worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'orcanvas/minimal/design.json')), 'nothing moves')
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d: any) => d.slug), ['fresh'])
  assert.deepEqual(home.workspaces[0].olderCanvas, { folder: 'orcanvas', designs: 2 })
  await worker.deactivate()
})

// ---- Not while the older folder is in use (review N6) ----

for (const state of ['working', 'blocked', 'waiting'] as const) {
  test(`nothing moves while an agent in the workspace is ${state}, and it moves on the next open once the agent is done (review N6)`, async () => {
    const root = await legacy('orcanvas')
    let agentState: string = state
    const { host, worker } = await boot({ w1: root }, 'w1', () => [{ terminalId: 't1', state: agentState }])
    await worker.command('fishbone-design.openCanvas')
    assert.ok(existsSync(path.join(root, 'orcanvas/minimal/design.json')), 'the agent may be writing to orcanvas/')
    assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'orcanvas/canvas.design.json' })
    agentState = 'done'
    await worker.command('fishbone-design.openCanvas')
    assert.ok(existsSync(path.join(root, 'fishbone-design/minimal/design.json')))
    await worker.deactivate()
  })
}

test('nothing moves while comments sent to an agent are not resolved yet (review N6)', async () => {
  const root = await legacy('design')
  writeFileSync(path.join(root, 'design/minimal/comments.json'), JSON.stringify({ version: 1, nextNumber: 2, comments: [{ id: 'c-0001', number: 1, body: 'Bigger', status: 'sent', createdAt: 1, sentAt: 2, anchor: { artboardId: 'a', dcId: 'title', path: 'h1', tag: 'h1', text: 'T', html: '<h1>', rect: { x: 0, y: 0, width: 1, height: 1 } } }] }))
  const { worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'design/minimal/comments.json')))
  assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  await worker.deactivate()
})

test('nothing moves while a new-design request waits for its design (review N6)', async () => {
  const root = await legacy('orcanvas')
  const { worker } = await boot({ w1: root }, 'w1', () => [{ terminalId: 't1', state: 'done' }])
  try {
    await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'Create a new design: a pricing page' })
    await worker.command('fishbone-design.openCanvas')
    assert.ok(existsSync(path.join(root, 'orcanvas/canvas.design.json')))
    assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  } finally {
    // The request's watch for its design would keep the run open.
    await worker.deactivate()
  }
})

test('nothing moves while another Orca workspace is opened at the older folder (review N6)', async () => {
  const root = await legacy('orcanvas')
  const { worker } = await boot({ w1: root, wo: path.join(root, 'orcanvas') }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'orcanvas/canvas.design.json')))
  assert.ok(!existsSync(path.join(root, 'fishbone-design')))
  await worker.deactivate()
})

test('nothing moves while an agent works in another workspace that holds the older folder (review N6)', async () => {
  const root = await legacy('orcanvas')
  const parent = path.dirname(root)
  const { worker } = await boot({ w1: root, wp: parent }, 'w1', (params) => (params?.workspaceId === 'wp' ? [{ terminalId: 'tp', state: 'working' }] : []))
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'orcanvas/canvas.design.json')))
  await worker.deactivate()
})

test('the home says why an older folder was kept, and stops saying it once the folder has moved (review N6)', async () => {
  const root = await legacy('orcanvas')
  let agentState = 'working'
  const { worker } = await boot({ w1: root }, 'w1', () => [{ terminalId: 't1', state: agentState }])
  await worker.command('fishbone-design.openCanvas')
  let home = await worker.request('dc.home', {})
  assert.deepEqual(home.workspaces[0].keptCanvas, { folder: 'orcanvas', reason: 'agent-working' })
  agentState = 'done'
  await worker.command('fishbone-design.openCanvas')
  home = await worker.request('dc.home', {})
  assert.equal(home.workspaces[0].keptCanvas ?? null, null)
  await worker.deactivate()
})

test('the home says nothing about a workspace opened at its canvas folder, which never moves', async () => {
  const root = await legacy('orcanvas')
  const { worker } = await boot({ wo: path.join(root, 'orcanvas') }, 'wo')
  await worker.command('fishbone-design.openCanvas')
  const home = await worker.request('dc.home', {})
  assert.equal(home.workspaces[0].keptCanvas ?? null, null)
  await worker.deactivate()
})

test('RR2-1: an unreadable comments.json is unknown request state, so the older folder stays where it is (review N6)', async () => {
  const root = await legacy('design')
  writeFileSync(path.join(root, 'design/minimal/comments.json'), '{"version":1,"comments":[{"status":"sent"')
  const { worker } = await boot({ w1: root }, 'w1')
  try {
    await worker.command('fishbone-design.openCanvas')
    assert.ok(existsSync(path.join(root, 'design/minimal/comments.json')))
    assert.ok(!existsSync(path.join(root, 'fishbone-design')))
    const home = await worker.request('dc.home', {})
    assert.equal(home.workspaces[0].keptCanvas?.reason, 'use-unknown')
  } finally {
    await worker.deactivate()
  }
})
