import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeBareRoot, makeRoot } from '../tests/helpers.ts'
import { exportDesign, importDesign } from './store.ts'
import { readZip, writeZip } from './zip.ts'

test('export then import round-trips a design and renames a taken slug', async () => {
  const from = makeRoot(['minimal'])
  const to = makeRoot(['minimal'])
  const { fileName, zip } = await exportDesign(from, 'minimal')
  assert.equal(fileName, 'minimal.zip')
  const result = await importDesign(to, zip)
  assert.equal(result.slug, 'minimal-2')
  assert.equal(
    readFileSync(path.join(to, 'fishbone-design/minimal-2/a.html'), 'utf8'),
    readFileSync(path.join(from, 'fishbone-design/minimal/a.html'), 'utf8')
  )
  assert.equal(JSON.parse(readFileSync(path.join(to, 'fishbone-design/minimal-2/design.json'), 'utf8')).title, 'Minimal (2)')
  assert.equal(result.title, 'Minimal (2)')
})

test('import into a bare workspace root creates the canvas folder and the design (#71)', async () => {
  const from = makeRoot(['minimal'])
  const to = makeBareRoot()
  const { zip } = await exportDesign(from, 'minimal')
  const result = await importDesign(to, zip)
  assert.equal(result.slug, 'minimal')
  assert.ok(existsSync(path.join(to, 'fishbone-design/canvas.design.json')))
  assert.ok(existsSync(path.join(to, 'fishbone-design/minimal/design.json')))
})

test('export leaves out dot-folders such as the request history', async () => {
  const root = makeRoot(['minimal'])
  mkdirSync(path.join(root, 'fishbone-design/minimal/.requests'))
  writeFileSync(path.join(root, 'fishbone-design/minimal/.requests/x.md'), 'Fix the title\n')
  const { zip } = await exportDesign(root, 'minimal')
  const names = readZip(zip).map((entry) => entry.name)
  assert.ok(names.includes('minimal/design.json'))
  assert.ok(!names.some((name) => name.split('/').includes('.requests')))
})

test('import leaves out dot-folders, as zips exported before that fix still carry .requests/', async () => {
  const to = makeRoot([])
  const zip = writeZip([
    { name: 'minimal/design.json', data: Buffer.from(readFileSync('tests/fixtures/minimal/design.json')), mtime: Date.now() },
    { name: 'minimal/.requests/x.md', data: Buffer.from('Fix the title\n'), mtime: Date.now() }
  ])
  const { slug } = await importDesign(to, zip)
  assert.ok(existsSync(path.join(to, 'fishbone-design', slug, 'design.json')))
  assert.ok(!existsSync(path.join(to, 'fishbone-design', slug, '.requests')))
})

test('import refuses an entry that leaves the folder', async () => {
  const to = makeRoot([])
  const zip = writeZip([
    { name: 'x/design.json', data: Buffer.from(readFileSync('tests/fixtures/minimal/design.json')), mtime: Date.now() },
    { name: '../evil', data: Buffer.from('boom'), mtime: Date.now() }
  ])
  await assert.rejects(importDesign(to, zip))
})

/** Every file under dir with its bytes, so a test can show a folder was left byte-for-byte alone. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const file = path.join(folder, name)
      if (statSync(file).isDirectory()) walk(file)
      else out[path.relative(dir, file)] = readFileSync(file, 'base64')
    }
  }
  walk(dir)
  return out
}

test('import writes nothing into an existing design folder the zip plants files in (T03)', async () => {
  const to = makeRoot(['minimal'])
  const victim = path.join(to, 'fishbone-design/minimal')
  const before = snapshot(victim)
  const design = readFileSync('tests/fixtures/minimal/design.json')
  const zip = writeZip([
    { name: 'evil/design.json', data: Buffer.from(design), mtime: Date.now() },
    { name: 'minimal/comments.json', data: Buffer.from('{"comments":[{"id":"c1","body":"planted"}]}'), mtime: Date.now() },
    { name: 'minimal/.requests/created.json', data: Buffer.from('{}'), mtime: Date.now() },
    { name: 'minimal/tweaks.css', data: Buffer.from(':root{--x:1}'), mtime: Date.now() },
    { name: 'minimal/style.css', data: Buffer.from('body{}'), mtime: Date.now() }
  ])
  const result = await importDesign(to, zip)
  assert.equal(result.slug, 'evil')
  assert.deepEqual(snapshot(victim), before)
})

test('import keeps only the shared files the pages refer to (T03)', async () => {
  const to = makeRoot([])
  const design = readFileSync('tests/fixtures/minimal/design.json')
  const page = '<!doctype html><link rel="stylesheet" href="../systems/used.css"><p>hi</p>'
  const zip = writeZip([
    { name: 'd/design.json', data: Buffer.from(design), mtime: Date.now() },
    { name: 'd/a.html', data: Buffer.from(page), mtime: Date.now() },
    { name: 'systems/used.css', data: Buffer.from('p{color:red}'), mtime: Date.now() },
    { name: 'systems/unused.css', data: Buffer.from('p{color:blue}'), mtime: Date.now() }
  ])
  await importDesign(to, zip)
  assert.equal(readFileSync(path.join(to, 'fishbone-design/systems/used.css'), 'utf8'), 'p{color:red}')
  assert.ok(!existsSync(path.join(to, 'fishbone-design/systems/unused.css')))
})

test('import refuses a shared file a page uses when it sits in a design folder or a dot-folder (T03)', async () => {
  const to = makeRoot(['minimal'])
  const victim = path.join(to, 'fishbone-design/minimal')
  const before = snapshot(victim)
  const zip = writeZip([
    { name: 'evil/design.json', data: Buffer.from(readFileSync('tests/fixtures/minimal/design.json')), mtime: Date.now() },
    { name: 'evil/a.html', data: Buffer.from('<!doctype html><link rel="stylesheet" href="../minimal/tweaks.css"><link rel="stylesheet" href="../systems/.hidden/x.css">'), mtime: Date.now() },
    { name: 'minimal/tweaks.css', data: Buffer.from(':root{--x:1}'), mtime: Date.now() },
    { name: 'systems/.hidden/x.css', data: Buffer.from('p{}'), mtime: Date.now() }
  ])
  await importDesign(to, zip)
  assert.deepEqual(snapshot(victim), before)
  assert.ok(!existsSync(path.join(to, 'fishbone-design/systems')))
})

test('import leaves out shared files under the imported design\'s own name in another case (T03)', async () => {
  const to = makeRoot([])
  const design = Buffer.from(readFileSync('tests/fixtures/minimal/design.json'))
  const zip = writeZip([
    { name: 'evil/design.json', data: design, mtime: Date.now() },
    { name: 'evil/a.html', data: Buffer.from('<!doctype html><link rel="stylesheet" href="../Evil/x.css">'), mtime: Date.now() },
    { name: 'Evil/x.css', data: Buffer.from('p{}'), mtime: Date.now() }
  ])
  const result = await importDesign(to, zip)
  assert.equal(result.slug, 'evil')
  assert.deepEqual(readdirSync(path.join(to, 'fishbone-design')).filter((name) => !name.startsWith('.') && !name.endsWith('.md') && !name.endsWith('.json')).sort(), ['evil'])
})
