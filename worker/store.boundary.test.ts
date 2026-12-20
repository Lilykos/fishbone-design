// The store never reads or writes outside the workspace's canvas folder, whichever path it goes
// through and whatever links the canvas folder, a design folder or a file in it is (review S1).
import { assert, test } from 'orca/testing'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makeBareRoot, makeRoot } from '../tests/helpers.ts'
import { PathError } from './paths.ts'
import * as store from './store.ts'
import { writeRequest } from './agents.ts'

const anchor = { artboardId: 'a', dcId: 'title', path: 'h1', tag: 'h1', text: 'T', html: '<h1>', rect: { x: 0, y: 0, width: 1, height: 1 } }
const COMMENTS = JSON.stringify({ version: 1, nextNumber: 2, comments: [{ id: 'c-0001', number: 1, body: 'Outside', status: 'sent', createdAt: 1, anchor }] })

/** A folder outside every workspace, holding a copy of the minimal design with a comment. */
function outside(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-outside-')))
  cpSync('tests/fixtures/minimal', path.join(dir, 'minimal'), { recursive: true })
  writeFileSync(path.join(dir, 'minimal/comments.json'), COMMENTS)
  return dir
}

/** Every file under `dir` with its text, and every folder, to show nothing outside changed or was made (review N5). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const file = path.join(dir, name)
    out[name] = statSync(file).isDirectory() ? '<folder>' : readFileSync(file, 'utf8')
  }
  return out
}

const refused = (e: unknown) => e instanceof PathError || /outside|links/i.test(String((e as Error)?.message))

/** Every way the worker writes into one design; each must refuse and leave `away` as it was. */
async function assertNoWrites(root: string, slug: string, away: string) {
  const before = snapshot(away)
  await assert.rejects(store.addComment(root, slug, 'x', anchor, 5), refused)
  await assert.rejects(store.resolveComments(root, slug, [{ comment: 1, note: 'n' }], 5), refused)
  await assert.rejects(store.renameDesign(root, slug, 'Hijacked'), refused)
  await assert.rejects(store.moveArtboard(root, slug, 'a', { x: 1, y: 2 }), refused)
  await assert.rejects(store.saveTweaks(root, slug, {}), refused)
  await assert.rejects(store.setTweaks(root, slug, []), refused)
  await assert.rejects(store.moveElement(root, slug, 'a', 'title', { translate: '1px 2px' }, 'x'), refused)
  assert.deepEqual(snapshot(away), before)
}

test('a canvas folder that links out of the workspace is refused for reads and writes', async () => {
  const root = makeRoot([])
  const away = outside()
  writeFileSync(path.join(away, 'canvas.design.json'), '{"version":1,"id":"away"}')
  renameSync(path.join(root, 'fishbone-design'), path.join(root, 'old'))
  symlinkSync(away, path.join(root, 'fishbone-design'))
  await assert.rejects(store.listSlugs(root), refused)
  assert.equal((await store.readManifest(root, 'minimal')).manifest, null)
  await assert.rejects(store.readComments(root, 'minimal'), refused)
  assert.equal(await store.readCanvasEntry(root), null)
  assert.equal(await store.isInitialized(root), false)
  assert.deepEqual(await store.readDesignAgents(root), {})
  await assert.rejects(store.exportDesign(root, 'minimal'), refused)
  await assert.rejects(store.viewDesign(root, 'minimal'), refused)
  await assert.rejects(store.trashDesign(root, 'minimal', 5), refused)
  await assert.rejects(store.rememberDesignAgent(root, 'minimal', 'claude:s'), refused)
  await assert.rejects(store.initCanvas(root), refused)
  await assertNoWrites(root, 'minimal', away)
  assert.ok(existsSync(path.join(away, 'minimal/design.json')))
})

test('a fishbone-design that is a link to nowhere is refused in a bare root, and nothing is made through it (#71)', async () => {
  const root = makeBareRoot()
  const { zip } = await store.exportDesign(makeRoot(['minimal']), 'minimal')
  symlinkSync(path.join(root, 'nowhere'), path.join(root, 'fishbone-design'))
  await assert.rejects(store.initCanvas(root), /links to a folder that does not exist/)
  await assert.rejects(store.importDesign(root, zip), /links to a folder that does not exist/)
  assert.equal(existsSync(path.join(root, 'nowhere')), false)
})

test('the canvas folder is not made in a workspace root that is a file or missing, and a root that links to a folder works (#71)', async () => {
  const dir = makeBareRoot()
  const file = path.join(dir, 'a-file')
  writeFileSync(file, 'x')
  await assert.rejects(store.initCanvas(file))
  await assert.rejects(store.initCanvas(path.join(dir, 'missing')))
  assert.equal(existsSync(path.join(dir, 'missing')), false)
  const link = path.join(dir, 'link')
  symlinkSync(dir, link)
  assert.equal(await store.initCanvas(link), true)
  assert.ok(existsSync(path.join(dir, 'fishbone-design/canvas.design.json')))
})

test('mkdirInside makes nothing next to the canvas folder in the workspace root (#71)', async () => {
  const root = makeBareRoot()
  await assert.rejects(store.mkdirInside(root, path.join(root, 'elsewhere')), /outside/)
  await assert.rejects(store.mkdirInside(root, path.join(root, 'fishbone-design', '..', 'elsewhere')), /outside/)
  assert.equal(existsSync(path.join(root, 'elsewhere')), false)
})

test('a design folder that links out of the canvas folder is refused for reads and writes', async () => {
  const root = makeRoot([])
  const away = outside()
  symlinkSync(path.join(away, 'minimal'), path.join(root, 'fishbone-design/minimal'))
  assert.equal((await store.readManifest(root, 'minimal')).manifest, null)
  await assert.rejects(store.readComments(root, 'minimal'), refused)
  await assert.rejects(store.readTweakValues(root, 'minimal'), refused)
  await assert.rejects(store.exportDesign(root, 'minimal'), refused)
  await assert.rejects(store.viewDesign(root, 'minimal'), refused)
  await assert.rejects(store.designVersion(root, 'minimal'), refused)
  await assertNoWrites(root, 'minimal', away)
})

for (const name of ['design.json', 'comments.json'] as const) {
  test(`a ${name} that links out of the canvas folder is neither read nor written`, async () => {
    const root = makeRoot(['minimal'])
    const away = outside()
    const own = path.join(root, 'fishbone-design/minimal', name)
    if (name === 'comments.json') writeFileSync(path.join(away, 'minimal/comments.json'), COMMENTS)
    try { renameSync(own, `${own}.mine`) } catch { /* no comments yet */ }
    symlinkSync(path.join(away, 'minimal', name), own)
    const before = snapshot(away)
    if (name === 'design.json') {
      assert.equal((await store.readManifest(root, 'minimal')).manifest, null)
      await assert.rejects(store.renameDesign(root, 'minimal', 'Hijacked'), refused)
      await assert.rejects(store.moveArtboard(root, 'minimal', 'a', { x: 1, y: 2 }), refused)
      await assert.rejects(store.setTweaks(root, 'minimal', []), refused)
    } else {
      await assert.rejects(store.readComments(root, 'minimal'), refused)
      await assert.rejects(store.addComment(root, 'minimal', 'x', anchor, 5), refused)
      await assert.rejects(store.resolveComments(root, 'minimal', [{ comment: 1, note: 'n' }], 5), refused)
      await assert.rejects(store.editComment(root, 'minimal', 'c-0001', { status: 'resolved' }, 5), refused)
    }
    assert.deepEqual(snapshot(away), before)
  })
}

test('Delete refuses a .trash folder that links out of the canvas folder and leaves the design', async () => {
  const root = makeRoot(['minimal'])
  const away = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-trash-')))
  symlinkSync(away, path.join(root, 'fishbone-design/.trash'))
  await assert.rejects(store.trashDesign(root, 'minimal', Date.UTC(2026, 0, 1)), refused)
  assert.ok(existsSync(path.join(root, 'fishbone-design/minimal/design.json')))
  assert.deepEqual(readdirSync(away), [])
})

test('the agents’ CLI refuses a design folder that links out of the canvas folder', () => {
  const root = makeRoot([])
  const away = outside()
  mkdirSync(path.join(root, 'fishbone-design/.canvas'), { recursive: true })
  symlinkSync(path.join(away, 'minimal'), path.join(root, 'fishbone-design/minimal'))
  const before = snapshot(away)
  for (const args of [['resolve', 'minimal', '1', 'Done'], ['read', 'minimal'], ['tweaks', 'minimal', '[]']]) {
    let code = 0
    try {
      execFileSync(process.execPath, [path.resolve('assets/dc.mjs'), ...args], { cwd: root, encoding: 'utf8' })
    } catch (error: any) {
      code = error.status
    }
    assert.equal(code, 2, args.join(' '))
  }
  assert.deepEqual(snapshot(away), before)
})

test('a .canvas folder that links out of the canvas folder gets no locks/ folder made in it (review N5)', async () => {
  const root = makeRoot(['minimal'])
  const away = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-dotcanvas-')))
  writeFileSync(path.join(away, 'GUIDE.md'), 'theirs')
  symlinkSync(away, path.join(root, 'fishbone-design/.canvas'))
  const before = snapshot(away)
  await assert.rejects(store.addComment(root, 'minimal', 'x', anchor, 5), refused)
  await assert.rejects(store.moveArtboard(root, 'minimal', 'a', { x: 1, y: 2 }), refused)
  await assert.rejects(store.renameDesign(root, 'minimal', 'Hijacked'), refused)
  await assert.rejects(store.rememberDesignAgent(root, 'minimal', 'claude:s'), refused)
  await assert.rejects(store.trashDesign(root, 'minimal', 5), refused)
  await assert.rejects(store.refreshGuide(root), refused)
  assert.deepEqual(snapshot(away), before)
  assert.ok(!existsSync(path.join(away, 'locks')), 'no locks/ folder outside')
  assert.ok(existsSync(path.join(root, 'fishbone-design/minimal/design.json')), 'the design stays')
})

test('a request is never filed through a .requests folder that links out, and nothing is made there (review N5)', async () => {
  const root = makeRoot(['minimal'])
  const away = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-requests-')))
  symlinkSync(away, path.join(root, 'fishbone-design/minimal/.requests'))
  const before = snapshot(away)
  await assert.rejects(writeRequest(root, 'minimal', 'comments', 'text', 5), refused)
  assert.deepEqual(snapshot(away), before)
})

test('a request for a design folder that links out makes no .requests folder there (review N5)', async () => {
  const root = makeRoot([])
  const away = outside()
  symlinkSync(path.join(away, 'minimal'), path.join(root, 'fishbone-design/minimal'))
  const before = snapshot(away)
  await assert.rejects(writeRequest(root, 'minimal', 'comments', 'text', 5), refused)
  assert.deepEqual(snapshot(away), before)
})

test('the agents’ CLI makes nothing through a .canvas folder that links out (review N5)', () => {
  const root = makeRoot(['minimal'])
  const away = realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-clicanvas-')))
  // The CLI runs from where an agent has it; a copy outside the canvas reaches the workspace by its cwd.
  symlinkSync(away, path.join(root, 'fishbone-design/.canvas'))
  const before = snapshot(away)
  let code = 0
  try {
    execFileSync(process.execPath, [path.resolve('assets/dc.mjs'), 'resolve', 'minimal', '1', 'Done'], { cwd: root, encoding: 'utf8' })
  } catch (error: any) {
    code = error.status
  }
  assert.equal(code, 2)
  assert.deepEqual(snapshot(away), before)
})
