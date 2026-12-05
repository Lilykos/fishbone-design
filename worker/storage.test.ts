// C9: an unreadable comments.json or tweaks.json is an error people see, never "no comments" or the
// default tweak values. The real worker over real files; a missing file is still fine (both are optional).
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { addComment, initCanvas, saveTweaks, setTweaks, summarize, viewDesignMeta } from './store.ts'
import { resetWorkspaceCache } from './workspace.ts'

async function boot(root: string) {
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces({ w1: root }), 'workspace.readContext': null, 'statusBar.update': {} } })
  return mountWorker(main, { host })
}

const anchor = { artboardId: 'a', dcId: 'p', path: 'body > p', tag: 'p', text: 'Hello', html: '<p>Hello</p>', rect: { x: 0, y: 0, width: 10, height: 10 } }

/** The minimal design with one comment and one saved tweak value, then `file` overwritten with `text`. */
async function broken(file: 'comments.json' | 'tweaks.json', text: string): Promise<string> {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  await addComment(root, 'minimal', 'Bigger', anchor as never, 1)
  await setTweaks(root, 'minimal', [{ id: 'radius', label: 'Radius', type: 'range', var: '--radius', default: 4, min: 0, max: 20, step: 1 } as never])
  await saveTweaks(root, 'minimal', { radius: 12 })
  writeFileSync(path.join(root, 'fishbone-design/minimal', file), text)
  return root
}

const brokenTweaks = (text: string) => broken('tweaks.json', text)

test('C9: a malformed comments.json is reported by the design view, the list and the home panel, not read as no comments', async () => {
  const worker = await boot(await broken('comments.json', '{"version":1,"comments":[{"id":'))
  const view = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.ok(view.manifest, 'the design itself still reads')
  assert.equal(view.error, null, 'design.json is fine')
  assert.match(view.commentsError ?? '', /comments\.json|JSON/)
  const list = await worker.request('dc.list', { ws: 'w1' })
  assert.equal(list.designs[0]!.storageError?.file, 'comments.json')
  const home = await worker.request('dc.home', {})
  assert.equal(home.designs[0]!.storageError?.file, 'comments.json')
  // History is not drawn as "nothing sent yet".
  await assert.rejects(worker.request('dc.rounds', { ws: 'w1', slug: 'minimal' }), (error: unknown) => error instanceof Error)
  await worker.deactivate()
})

test('C9: a comments.json that breaks the schema is reported too', async () => {
  const worker = await boot(await broken('comments.json', '{"version":1,"comments":[{"id":3}]}'))
  const view = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.match(view.commentsError ?? '', /comments\.json/)
  await worker.deactivate()
})

test('C9: a malformed tweaks.json is reported, rather than shown as the default values', async () => {
  const worker = await boot(await broken('tweaks.json', '{"version":1,"values":'))
  const view = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.equal(view.error, null)
  assert.match(view.tweaksError ?? '', /JSON|tweaks\.json/)
  const list = await worker.request('dc.list', { ws: 'w1' })
  assert.equal(list.designs[0]!.storageError?.file, 'tweaks.json')
  await worker.deactivate()
})

test('C9: missing comments.json and tweaks.json are not errors', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const worker = await boot(root)
  const view = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.equal(view.commentsError ?? null, null)
  assert.equal(view.tweaksError ?? null, null)
  const list = await worker.request('dc.list', { ws: 'w1' })
  assert.equal(list.designs[0]!.storageError ?? null, null)
  assert.deepEqual((await worker.request('dc.rounds', { ws: 'w1', slug: 'minimal' })).rounds, [])
  await worker.deactivate()
})

test('C9 (d): declaring tweaks over an unreadable tweaks.json refuses, and leaves the file as it was', async () => {
  const broken = '{"version":1,"values":'
  const root = await brokenTweaks(broken)
  const file = path.join(root, 'fishbone-design/minimal/tweaks.json')
  await assert.rejects(
    setTweaks(root, 'minimal', [{ id: 'gap', label: 'Gap', type: 'range', var: '--gap', default: 8, min: 0, max: 40, step: 1 } as never]),
    (error: unknown) => error instanceof Error && /tweaks\.json/.test(error.message),
  )
  assert.equal(readFileSync(file, 'utf8'), broken, 'the saved values are not replaced by the defaults')
})

test('C9 (a): the store\'s own summary and design view say which file can\'t be read, from their one read', async () => {
  const root = await broken('comments.json', '{"version":1,"comments":[{"id":')
  const summary = await summarize(root, 'minimal')
  assert.equal(summary.storageError?.file, 'comments.json')
  assert.match(summary.storageError?.detail ?? '', /minimal\/comments\.json is not valid JSON/)
  const view = await viewDesignMeta(root, 'minimal')
  assert.equal(view.error, null, 'error is design.json\'s alone')
  assert.match(view.commentsError ?? '', /minimal\/comments\.json/)
  assert.equal(view.tweaksError ?? null, null)
  const tweaks = await brokenTweaks('{"version":1,"values":')
  assert.match((await viewDesignMeta(tweaks, 'minimal')).tweaksError ?? '', /minimal\/tweaks\.json is not valid JSON/)
  assert.equal((await summarize(tweaks, 'minimal')).storageError?.file, 'tweaks.json')
})
