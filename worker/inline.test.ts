// S4: one page's rendering work is bounded as a whole, not only per file. Real files in a temp folder,
// rendered by the real inlineHtml (and, at the end, by the worker's dc.artboard).
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { randomBytes } from 'node:crypto'
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { inlineHtml, MAX_INLINED_BYTES, MAX_INLINED_FILES, MAX_PAGE_SOURCE } from './inline.ts'
import { viewArtboard } from './store.ts'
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
