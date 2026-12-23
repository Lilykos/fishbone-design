import { assert, test } from 'orca/testing'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { makeBareRoot, makeRoot } from '../tests/helpers.ts'
import { closeAll, summarizePaths, watchRoot } from './watch.ts'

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

/** Writes until the watch delivers `rel` (FSEvents can start late), then reports whether it did. */
async function sees(seen: string[], file: string, rel: string): Promise<boolean> {
  for (let i = 0; i < 24 && !seen.includes(rel); i++) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `x${i}`)
    await wait(250)
  }
  return seen.includes(rel)
}

test('the watch follows designRoot when the choice between an empty new folder and an older one flips (#74)', async () => {
  const root = makeBareRoot()
  const canvas = (folder: string, slug?: string) => {
    mkdirSync(path.join(root, folder, slug ?? ''), { recursive: true })
    writeFileSync(path.join(root, folder, 'canvas.design.json'), '{"version":1}')
    if (slug) writeFileSync(path.join(root, folder, slug, 'design.json'), '{}')
  }
  canvas('design', 'old')
  canvas('fishbone-design')
  const seen: string[] = []
  let lists = 0
  const stop = watchRoot(root, (paths) => {
    if (summarizePaths(paths).list) lists++
    seen.push(...paths)
  })
  try {
    await wait(1000)
    // The older folder is in use; the new one gains its first design.
    seen.length = 0
    lists = 0
    canvas('fishbone-design', 'fresh')
    await wait(1200)
    assert.equal(lists, 1, 'one list change for the flip')
    assert.ok(await sees(seen, path.join(root, 'fishbone-design/fresh/a.css'), 'fresh/a.css'), 'the new folder is watched')
    seen.length = 0
    writeFileSync(path.join(root, 'design/old/b.css'), 'x')
    await wait(800)
    assert.deepEqual(seen, [], 'nothing is watched on the older folder any more')
    // The new folder is removed: the older one is in use again.
    rmSync(path.join(root, 'fishbone-design'), { recursive: true })
    await wait(1200)
    assert.ok(lists >= 2, 'the list change is posted')
    seen.length = 0
    assert.ok(await sees(seen, path.join(root, 'design/old/c.css'), 'old/c.css'), 'the older folder is watched again')
    // The older folder disappears while the new one is empty: the new one is in use.
    canvas('fishbone-design')
    await wait(1200)
    rmSync(path.join(root, 'design'), { recursive: true })
    await wait(1200)
    seen.length = 0
    assert.ok(await sees(seen, path.join(root, 'fishbone-design/d/e.css'), 'd/e.css'), 'the new folder is watched after the older one is gone')
  } finally {
    stop()
    closeAll()
  }
})

test('the watch follows the new folder when its first design folder is made before its design.json (#74)', async () => {
  const root = makeBareRoot()
  for (const folder of ['design', 'fishbone-design']) {
    mkdirSync(path.join(root, folder), { recursive: true })
    writeFileSync(path.join(root, folder, 'canvas.design.json'), '{"version":1}')
  }
  mkdirSync(path.join(root, 'design/old'))
  writeFileSync(path.join(root, 'design/old/design.json'), '{}')
  let lists = 0
  const stop = watchRoot(root, (paths) => {
    if (summarizePaths(paths).list) lists++
  })
  try {
    await wait(1000)
    lists = 0
    // dc.mjs create makes the folder, then writes design.json a moment later; only the second flips designRoot.
    mkdirSync(path.join(root, 'fishbone-design/fresh'))
    await wait(800)
    assert.equal(lists, 0, 'an empty folder flips nothing')
    writeFileSync(path.join(root, 'fishbone-design/fresh/design.json'), '{}')
    await wait(1200)
    assert.equal(lists, 1, 'the flip posts one list change')
  } finally {
    stop()
    closeAll()
  }
})
