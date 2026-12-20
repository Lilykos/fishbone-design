import { assert, test } from 'orca/testing'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { makeRoot } from '../tests/helpers.ts'
import { closeAll, watchRoot } from './watch.ts'

test('watching a folder that does not exist does not throw', () => {
  const stop = watchRoot(path.join(tmpdir(), 'dc-no-such-folder-' + Date.now()), () => {})
  stop()
})

test('a watched workspace that is deleted does not crash the worker', async () => {
  const root = makeRoot(['minimal'])
  const crashes: unknown[] = []
  const onCrash = (error: unknown) => crashes.push(error)
  process.on('uncaughtException', onCrash)
  const stop = watchRoot(root, () => {})
  await new Promise((r) => setTimeout(r, 300))
  rmSync(root, { recursive: true, force: true })
  await new Promise((r) => setTimeout(r, 1200))
  stop()
  closeAll()
  process.off('uncaughtException', onCrash)
  assert.deepEqual(crashes, [])
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('a watcher moves to the canvas folder when Open canvas renames it (#74)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), '{"version":1}')
  renameSync(path.join(root, 'fishbone-design'), path.join(root, 'orcanvas'))
  const seen: string[] = []
  const stop = watchRoot(root, (paths) => seen.push(...paths))
  await wait(700)
  renameSync(path.join(root, 'orcanvas'), path.join(root, 'fishbone-design'))
  await wait(1200)
  seen.length = 0
  const style = path.join(root, 'fishbone-design/minimal/style.css')
  for (let i = 0; i < 40 && !seen.includes('minimal/style.css'); i++) {
    writeFileSync(style, `body{margin:${i}px}`)
    await wait(250)
  }
  stop()
  closeAll()
  assert.ok(seen.includes('minimal/style.css'), 'the watch still follows the old design/ folder')
})
