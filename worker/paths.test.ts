import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import { designRoot, PathError, resolveInside } from './paths.ts'
import { inlineHtml } from './inline.ts'
import { initCanvas, listSlugs } from './store.ts'

test('a fresh canvas leaves a project’s design folder alone', async () => {
  const root = makeRoot([])
  const notes = path.join(root, 'design')
  mkdirSync(notes)
  writeFileSync(path.join(notes, 'README.md'), '# Project designs')
  await initCanvas(root)
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  assert.ok(!existsSync(path.join(notes, 'canvas.design.json')))
})

for (const name of ['orcanvas', 'design']) {
  test(`a canvas still in ${name}/ is renamed to fishbone-design/ and keeps its designs`, async () => {
    const root = makeRoot(['minimal'])
    await initCanvas(root)
    const current = path.join(root, 'fishbone-design')
    renameSync(current, path.join(root, name))
    assert.equal(designRoot(root), current)
    assert.ok(!existsSync(path.join(root, name)))
    assert.deepEqual(await listSlugs(root), ['minimal'])
  })
}

test('a design/ folder that is not a canvas is left alone', () => {
  const root = makeRoot([])
  rmSync(path.join(root, 'fishbone-design'), { recursive: true })
  mkdirSync(path.join(root, 'design'))
  assert.equal(designRoot(root), path.join(root, 'fishbone-design'))
  assert.ok(existsSync(path.join(root, 'design')))
})

test('resolveInside refuses .. out of fishbone-design/', async () => {
  const root = makeRoot(['minimal'])
  const d = path.join(root, 'fishbone-design')
  await assert.rejects(resolveInside(d, path.join(d, 'minimal'), '../../../etc/passwd'), (e: unknown) => e instanceof PathError)
})

test('inlineHtml refuses a symlink that leads outside fishbone-design/', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'secret.css'), 'body{color:red}')
  symlinkSync(path.join(root, 'secret.css'), path.join(root, 'fishbone-design/minimal/evil.css'))
  const html = '<link rel="stylesheet" href="evil.css">'
  const r = await inlineHtml(html, path.join(root, 'fishbone-design/minimal/a.html'), path.join(root, 'fishbone-design'))
  assert.ok(!/color:red/.test(r.html))
})
