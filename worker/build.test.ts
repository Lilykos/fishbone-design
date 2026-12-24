// T12: a build request is a file the agent reads; it changes no comment and starts no drawing, and the banner says "building".
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { addComment, initCanvas } from './store.ts'
import { markOwned } from './owned.ts'
import { resetWorkspaceCache } from './workspace.ts'
import '../shared/protocol.ts'

const anchor = { artboardId: 'a', dcId: 'p', path: 'body > p', tag: 'p', text: 'Hello', html: '<p>', rect: { x: 0, y: 0, width: 1, height: 1 } }
const dir = (root: string) => path.join(root, 'fishbone-design/minimal')

/** The agent's state as agents.list reports it; a test can end its turn. */
let agentState = 'working'

async function boot(root: string) {
  agentState = 'working'
  resetWorkspaceCache()
  markOwned('ours')
  const host = mockHost({
    storage: { owned: { ours: { ws: 'w1', at: Date.now() } } } as never,
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [{ id: 'ours' }] },
      'agents.list': () => ({ agents: [{ terminalId: 'ours', title: 'Claude', agent: 'claude', state: agentState, stateStartedAt: Date.now() - 1000, sessionId: 's1', task: null }] }),
      'notifications.show': { shown: true },
      'statusBar.update': {},
      'terminal.sendText': { accepted: true },
    },
  })
  return mountWorker(main, { host })
}

const bannerOf = (worker: Awaited<ReturnType<typeof boot>>) => (worker.posts.filter((p) => p.event === 'dc.status').at(-1)!.payload as any).status

test('a build request is written to .requests/<time>-build.md and changes no comment, snapshot or file of the design', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  await addComment(root, 'minimal', 'Make it bigger', anchor, 1)
  const files = () => readdirSync(dir(root)).sort()
  const before = { names: files(), comments: readFileSync(path.join(dir(root), 'comments.json'), 'utf8'), design: readFileSync(path.join(dir(root), 'design.json'), 'utf8') }
  const worker = await boot(root)
  const sent = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'build', text: 'Please build the design', terminalId: 'ours' })
  assert.match(sent.request, /^fishbone-design\/minimal\/\.requests\/\d{8}-\d{6}-build\.md$/)
  assert.match(readFileSync(path.join(root, sent.request), 'utf8'), /Please build the design/)
  assert.deepEqual(readdirSync(path.join(dir(root), '.requests')).sort(), ['.gitignore', path.basename(sent.request)], 'no record of sent comments beside it')
  assert.equal(readFileSync(path.join(dir(root), 'comments.json'), 'utf8'), before.comments)
  assert.equal(readFileSync(path.join(dir(root), 'design.json'), 'utf8'), before.design)
  assert.deepEqual(files().filter((n) => n !== '.requests'), before.names.filter((n) => n !== '.requests'))
  assert.equal(existsSync(path.join(dir(root), '.snapshots')), false)
  await worker.deactivate()
})

test('while the agent builds, the banner says it is building and nothing is drawing', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const worker = await boot(root)
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'build', text: 'Please build the design', terminalId: 'ours' })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'working', receivedAt: Date.now(), terminalId: 'ours' })
  const status = bannerOf(worker)
  assert.equal(status.drawing, null)
  assert.equal(status.banner.kind, 'building')
  assert.match(status.banner.text, /Claude is building .* in your project/)
  assert.match(status.banner.short, /building/)
  assert.deepEqual(status.designs.map((d: any) => d.state.state), ['all'], 'the design is not in Working')
  await worker.deactivate()
})

test('the building banner ends when the agent\'s turn ends', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const worker = await boot(root)
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'build', text: 'Please build the design', terminalId: 'ours' })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'working', receivedAt: Date.now(), terminalId: 'ours' })
  assert.equal(bannerOf(worker).banner.kind, 'building')
  agentState = 'done'
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'done', receivedAt: Date.now(), terminalId: 'ours' })
  assert.notEqual(bannerOf(worker).banner.kind, 'building')
  await worker.deactivate()
})

test('a comments request to the same agent still shows as working on the design, not building', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const worker = await boot(root)
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'tweaks', text: 'Please add tweaks', terminalId: 'ours' })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', state: 'working', receivedAt: Date.now(), terminalId: 'ours' })
  assert.notEqual(bannerOf(worker).banner.kind, 'building')
  await worker.deactivate()
})
