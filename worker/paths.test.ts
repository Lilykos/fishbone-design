import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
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
  assert.ok(existsSync(path.join(root, 'orcanvas/canvas.design.json')))
  assert.ok(!existsSync(path.join(notes, 'canvas.design.json')))
})

test('existing canvas data stays available after renaming its folder', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const legacy = path.join(root, 'design')
  const current = path.join(root, 'orcanvas')
  renameSync(current, legacy)
  assert.equal(designRoot(root), legacy)
  assert.deepEqual(await listSlugs(root), ['minimal'])
  renameSync(legacy, current)
  assert.deepEqual(await listSlugs(root), ['minimal'])
})

test('resolveInside refuses .. out of orcanvas/', async () => {
  const root = makeRoot(['minimal'])
  const d = path.join(root, 'orcanvas')
  await assert.rejects(resolveInside(d, path.join(d, 'minimal'), '../../../etc/passwd'), (e: unknown) => e instanceof PathError)
})

test('inlineHtml refuses a symlink that leads outside orcanvas/', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'secret.css'), 'body{color:red}')
  symlinkSync(path.join(root, 'secret.css'), path.join(root, 'orcanvas/minimal/evil.css'))
  const html = '<link rel="stylesheet" href="evil.css">'
  const r = await inlineHtml(html, path.join(root, 'orcanvas/minimal/a.html'), path.join(root, 'orcanvas'))
  assert.ok(!/color:red/.test(r.html))
})
