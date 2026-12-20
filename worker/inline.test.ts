// S4: one page's rendering work is bounded as a whole, not only per file. Real files in a temp folder,
// rendered by the real inlineHtml (and, at the end, by the worker's dc.artboard).
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { randomBytes } from 'node:crypto'
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { inlineHtml, MAX_INLINED_BYTES, MAX_INLINED_FILES, MAX_PAGE_SOURCE } from './inline.ts'
import { exportDesign, viewArtboard } from './store.ts'
import { readZip } from './zip.ts'
import { resetWorkspaceCache } from './workspace.ts'

function folder(): { root: string; dir: string; page: string } {
  const root = path.join(makeRoot(['minimal']), 'fishbone-design')
  const dir = path.join(root, 'minimal')
  return { root, dir, page: path.join(dir, 'a.html') }
}

test('S4: the limits are what the code says, and sensible together', () => {
  assert.equal(MAX_PAGE_SOURCE, 8 * 1024 * 1024)
  assert.equal(MAX_INLINED_BYTES, 24 * 1024 * 1024)
  assert.equal(MAX_INLINED_FILES, 2000)
})

test('S4: the same near-limit image referenced hundreds of times is refused, not expanded hundreds of times', async () => {
  const { root, dir, page } = folder()
  writeFileSync(path.join(dir, 'assets/big.png'), randomBytes(1024 * 1024))
  const html = `<!doctype html><body>${'<img src="assets/big.png">'.repeat(300)}</body>`
  await assert.rejects(inlineHtml(html, page, root), (e: any) => /^\[page_assets_too_big\]/.test(e.message))
})

test('S4: CSS imports that branch at every level are refused once they reach the file limit', async () => {
  const { root, dir, page } = folder()
  const css = path.join(dir, 'css')
  mkdirSync(css)
  // Each level imports the next one twelve times: 12^4 = 20 736 imports from four tiny files.
  for (let level = 0; level < 4; level++) writeFileSync(path.join(css, `l${level}.css`), `@import "l${level + 1}.css";\n`.repeat(12) + `.l${level}{color:red}`)
  writeFileSync(path.join(css, 'l4.css'), '.leaf{color:blue}')
  const html = '<!doctype html><head><link rel="stylesheet" href="css/l0.css"></head><body></body>'
  await assert.rejects(inlineHtml(html, page, root), (e: any) => /^\[page_too_many_files\]/.test(e.message))
})

test('S4: a page whose own HTML is over the limit is refused before anything is inlined', async () => {
  const { root, page } = folder()
  const html = `<!doctype html><body><p>${'x'.repeat(MAX_PAGE_SOURCE)}</p></body>`
  await assert.rejects(inlineHtml(html, page, root), (e: any) => /^\[page_source_too_big\]/.test(e.message))
})

test('S4: a page within the budget still inlines every copy of a repeated image', async () => {
  const { root, dir, page } = folder()
  writeFileSync(path.join(dir, 'assets/dot.png'), Buffer.from([1, 2, 3]))
  const { html } = await inlineHtml(`<img src="assets/dot.png"><img src="assets/dot.png">`, page, root)
  assert.equal(html.split('data:image/png;base64,AQID').length - 1, 2)
})

test('S4: the canvas shows an over-budget page as a page error that says why', async () => {
  const workspace = makeRoot(['minimal'])
  const dir = path.join(workspace, 'fishbone-design/minimal')
  writeFileSync(path.join(dir, 'assets/big.png'), randomBytes(1024 * 1024))
  writeFileSync(path.join(dir, 'a.html'), `<!doctype html><body>${'<img src="assets/big.png">'.repeat(300)}</body>`)
  resetWorkspaceCache()
  const worker = await mountWorker(main, { host: mockHost({ results: workspaces({ w1: workspace }) }) })
  const part = await worker.request('dc.artboard', { ws: 'w1', slug: 'minimal', artboardId: 'a', offset: 0 })
  assert.equal(part.chunk, '')
  assert.match(part.error ?? '', /^\[page_assets_too_big\]/)
  await worker.deactivate()
})

test('S4 (b): a page file over the limit is refused from its size, before it is read whole', async () => {
  const workspace = makeRoot(['minimal'])
  const page = path.join(workspace, 'fishbone-design/minimal/a.html')
  // A sparse 3 GiB file: reading it whole would fail (or take all the memory) before any check of its text.
  truncateSync(page, 3 * 1024 * 1024 * 1024)
  const started = Date.now()
  const view = await viewArtboard(workspace, 'minimal', 'a')
  assert.equal(view.html, null)
  assert.match(view.error ?? '', /^\[page_source_too_big\] a\.html is over 8 MB of HTML/)
  assert.ok(Date.now() - started < 2_000, 'answered from the size alone')
})

test('S4 (c): exporting a page over the rendering budget still takes every file it uses, from outside its folder too', async () => {
  const workspace = makeRoot(['minimal'])
  const canvas = path.join(workspace, 'fishbone-design')
  mkdirSync(path.join(canvas, 'systems'))
  const image = randomBytes(1024 * 1024)
  writeFileSync(path.join(canvas, 'systems/big.png'), image)
  writeFileSync(path.join(canvas, 'systems/base.css'), '@import "more.css"; body{margin:0}')
  writeFileSync(path.join(canvas, 'systems/more.css'), '.x{background:url(big.png)}')
  // 300 copies of a 1 MB image: too much to draw, nothing wrong with exporting.
  writeFileSync(path.join(canvas, 'minimal/a.html'), `<!doctype html><head><link rel="stylesheet" href="../systems/base.css"></head><body>${'<img src="../systems/big.png">'.repeat(300)}</body>`)
  const { zip } = await exportDesign(workspace, 'minimal')
  const names = readZip(zip).map((entry) => entry.name)
  for (const name of ['systems/big.png', 'systems/base.css', 'systems/more.css']) assert.ok(names.includes(name), `${name} is in the zip: ${names.join(', ')}`)
})

test('S4 (c): an export with a page too big to list its files refuses and names the page, rather than leaving files out', async () => {
  const workspace = makeRoot(['minimal'])
  truncateSync(path.join(workspace, 'fishbone-design/minimal/a.html'), MAX_PAGE_SOURCE + 1)
  await assert.rejects(exportDesign(workspace, 'minimal'), (error: unknown) => error instanceof Error && /^\[page_source_too_big\] a\.html/.test(error.message))
})

// #88: a page of tags left unclosed, or of CSS left open, is read in linear time. Each shape here took seconds or minutes per
// 100 KB before the scans were bounded; the bound is generous, so only that quadratic cost fails it.
for (const [shape, unit] of [
  ['unclosed <img> tags', '<img alt="x" '],
  ['unclosed <link> tags', '<link rel="stylesheet" href="x.css" '],
  ['unclosed <script> tags', '<script src="x.js" '],
  ['unclosed <script> elements', '<script>'],
  ['unclosed <style> tags', '<style media="x" '],
  ['url( with no closing bracket', '<style>url(a '],
  ['@import with no semicolon', '<style>@import x '],
] as const) {
  test(`#88: a page of ${shape} is read in linear time`, async () => {
    const { root, page } = folder()
    const html = unit.repeat(Math.ceil((109 * 1024) / unit.length)) + (unit.startsWith('<style>') ? '</style>' : '')
    const started = performance.now()
    await inlineHtml(html, page, root)
    const elapsed = performance.now() - started
    assert.ok(elapsed < 400, `read in ${elapsed.toFixed(0)} ms, which is quadratic`)
  })
}

test('#88: a file whose name has a bare % (100%.png) is inlined, not a failure of the whole page', async () => {
  const { root, dir, page } = folder()
  writeFileSync(path.join(dir, '100%.png'), Buffer.from([1, 2, 3]))
  const { html } = await inlineHtml('<img src="100%.png"><img src="100%25.png">', page, root)
  // 100%25.png is the same file, escaped: both load.
  assert.equal(html.split('data:image/png;base64,AQID').length - 1, 2)
  assert.match(html, /<img src="data:image\/png;base64,AQID"><img src="data:image\/png;base64,AQID">/)
})

test('#88: a quoted url() may hold a bracket, as before the bounded scan', async () => {
  const { root, dir, page } = folder()
  writeFileSync(path.join(dir, 'img(1.png'), Buffer.from([1, 2, 3]))
  const { html } = await inlineHtml('<style>.a{background:url("img(1.png")}</style>', page, root)
  assert.match(html, /url\("data:image\/png;base64,AQID"\)/)
})
