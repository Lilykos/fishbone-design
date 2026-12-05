// Which agent terminals Stop may touch: the ones this plugin opened, remembered across a worker restart.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { initCanvas } from './store.ts'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { resetWorkspaceCache } from './workspace.ts'

// One turn's start, as Orca keeps it while the state lasts (a new time on every list would be a new working spell each look).
const turnStart = Date.now() - 1000
const agent = (terminalId: string, state = 'working', sessionId = 's1') => ({ terminalId, title: 'Claude', agent: 'claude', state, stateStartedAt: turnStart, sessionId, task: null })
const longAgo = Date.now() - 60 * 60_000

async function boot(root: string, agents: () => unknown[], storage: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': () => ({ workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: (agents() as Array<{ terminalId: string }>).map((row) => ({ id: row.terminalId })).concat([{ id: 'ours' }, { id: 'theirs' }]) }),
      'agents.list': () => ({ agents: agents() }),
      'notifications.show': { shown: true },
      'statusBar.update': {},
      'terminal.sendText': { accepted: true },
      ...extra,
    },
    storage: storage as never,
  })
  return { host, worker: await mountWorker(main, { host }) }
}
const canStopNow = async (worker: Awaited<ReturnType<typeof boot>>['worker']) => (await worker.request('dc.status', { ws: 'w1' })).canStop
const stored = (host: Awaited<ReturnType<typeof boot>>['host']) => host.data().storage.owned as Record<string, { ws: string; at: number }> | undefined

test('a launched agent is remembered in plugin storage and still stoppable after the worker restarts', async () => {
  const root = makeRoot([])
  let launched = false
  const first = await boot(root, () => (launched ? [agent('new-t')] : []), {}, { 'agent.launch': () => { launched = true; return { terminalId: 'new-t' } } })
  await first.worker.request('dc.start', { ws: 'w1', brief: 'A pricing page', kind: 'wireframe', agent: 'claude' })
  assert.equal(await canStopNow(first.worker), true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(Object.keys(stored(first.host) ?? {}), ['new-t'])
  await first.worker.deactivate()
  // A new worker: nothing in memory, only what storage kept (the owned terminals and the request's run).
  const second = await boot(root, () => [agent('new-t')], { ...first.host.data().storage })
  assert.equal(await canStopNow(second.worker), true)
  await second.worker.deactivate()
})

test('a request to an agent launched earlier keeps it stoppable; an agent the person started is never marked', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const mine = await boot(root, () => [agent('ours')], { owned: { ours: { ws: 'w1', at: longAgo } } })
  await mine.worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', terminalId: 'ours' })
  assert.equal(await canStopNow(mine.worker), true)
  assert.ok(stored(mine.host)!.ours.at > longAgo, 'the entry is refreshed, not lost')
  await mine.worker.deactivate()

  const theirs = await boot(root, () => [agent('theirs')])
  await theirs.worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x', terminalId: 'theirs' })
  assert.equal(await canStopNow(theirs.worker), false)
  assert.equal(stored(theirs.host), undefined)
  await theirs.worker.deactivate()
})

test('a resumed agent is remembered as ours', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'claude:s-old' } }))
  let resumed = false
  const { host, worker } = await boot(root, () => (resumed ? [agent('R', 'waiting', 's-old')] : []), {}, { 'agent.resume': () => { resumed = true; return { terminalId: 'R', started: true } } })
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(Object.keys(stored(host) ?? {}), ['R'])
  await worker.deactivate()
})

test('terminals Orca no longer lists are dropped from storage; recent ones and other workspaces are kept', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { host, worker } = await boot(root, () => [agent('alive')], {
    owned: {
      alive: { ws: 'w1', at: longAgo },
      gone: { ws: 'w1', at: longAgo },
      fresh: { ws: 'w1', at: Date.now() - 1000 },
      elsewhere: { ws: 'w2', at: longAgo },
    },
  })
  await worker.request('dc.status', { ws: 'w1' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(Object.keys(stored(host)!).sort(), ['alive', 'elsewhere', 'fresh'])
  await worker.deactivate()
})

test('a failed agent listing prunes nothing', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { host, worker } = await boot(root, () => { throw new Error('no list') }, { owned: { gone: { ws: 'w1', at: longAgo } } })
  await worker.request('dc.status', { ws: 'w1' })
  assert.deepEqual(Object.keys(stored(host)!), ['gone'])
  await worker.deactivate()
})
