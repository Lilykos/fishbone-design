import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { makeBareRoot, makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { resetWorkspaceCache } from './workspace.ts'

const ctx = (id: string) => ({ workspaceId: id, branch: 'main', displayName: 'x', terminals: [] })

async function boot(map: Record<string, string>, focused: string) {
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces(map), 'workspace.readContext': ctx(focused), 'editor.open': { opened: true }, 'statusBar.update': {} } })
  return { host, worker: await mountWorker(main, { host }) }
}

test('Open canvas sets the focused workspace up and opens its canvas entry', async () => {
  const root = makeRoot([])
  const { host, worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'fishbone-design/canvas.design.json' })
  await worker.deactivate()
})

test('Open canvas and New design install the agent CLI (T02)', async () => {
  const bundle = readFileSync(path.resolve('assets/dc.mjs'))
  for (const command of ['fishbone-design.openCanvas', 'fishbone-design.newDesign']) {
    const root = makeRoot([])
    const { worker } = await boot({ w1: root }, 'w1')
    await worker.command(command)
    assert.ok(readFileSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')).equals(bundle), command)
    await worker.deactivate()
  }
})

test('Open canvas in a bare workspace root creates the canvas folder and opens its entry (#71)', async () => {
  const root = makeBareRoot()
  const { host, worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.openCanvas')
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'w1', path: 'fishbone-design/canvas.design.json' })
  await worker.deactivate()
})

test('Open canvas in a workspace opened at fishbone-design/ opens the entry beside it', async () => {
  const root = makeRoot(['minimal'])
  await (await import('./store.ts')).initCanvas(root)
  const { host, worker } = await boot({ wd: path.join(root, 'fishbone-design') }, 'wd')
  await worker.command('fishbone-design.openCanvas')
  assert.deepEqual((host.callsOf('editor.open') as any[])[0], { workspaceId: 'wd', path: 'canvas.design.json' })
  await worker.deactivate()
})

test('New design opens the canvas and leaves a note for it to start one', async () => {
  const root = makeRoot([])
  const { host, worker } = await boot({ w1: root }, 'w1')
  await worker.command('fishbone-design.newDesign')
  assert.equal(host.callsOf('editor.open').length, 1)
  assert.equal(host.data().storage['pendingNew:w1'], true)
  await worker.deactivate()
})

test('the status bar item shows whenever a workspace is focused', async () => {
  const plain = makeRoot([])
  const used = makeRoot(['minimal'])
  await (await import('./store.ts')).initCanvas(used)
  const { host, worker } = await boot({ p: plain, u: used }, 'p')
  await worker.emit('workspace.changed', { context: ctx('u') })
  await worker.emit('workspace.changed', { context: ctx('p') })
  const updates = (host.callsOf('statusBar.update') as any[]).map((u) => u.visible).filter((visible) => visible !== undefined)
  // The last update is for the last event, even though an earlier one finished later.
  assert.deepEqual(updates.slice(-2), [true, true])
  await worker.deactivate()
})
