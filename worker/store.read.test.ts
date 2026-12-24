import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import { readZip } from './zip.ts'
import { exportDesign, isInitialized, listSlugs, readDesignAgents, readManifest, summarize, viewArtboard, viewDesignMeta } from './store.ts'

test('listSlugs ignores trash, dotfolders and folders without design.json', async () => {
  const root = makeRoot()
  mkdirSync(path.join(root, 'fishbone-design/.trash/old'), { recursive: true })
  mkdirSync(path.join(root, 'fishbone-design/systems'))
  assert.deepEqual(await listSlugs(root), ['minimal', 'sample-alternatives'])
})

test('readManifest reports half-written JSON', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/minimal/design.json'), '{"version":1,')
  const r = await readManifest(root, 'minimal')
  assert.equal(r.manifest, null)
  assert.match(r.error ?? '', /JSON/)
})

test('isInitialized accepts either the Orca entry or the Paseo marker', async () => {
  const root = makeRoot(['minimal'])
  assert.equal(await isInitialized(root), false)
  writeFileSync(path.join(root, 'fishbone-design/canvas.json'), '{"version":1}')
  assert.equal(await isInitialized(root), true)
})

test('readDesignAgents prefers canvas.design.json and falls back to canvas.json', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.json'), JSON.stringify({ version: 1, agents: { minimal: 'paseo-agent' } }))
  assert.deepEqual(await readDesignAgents(root), { minimal: 'paseo-agent' })
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { minimal: 'orca-session' } }))
  assert.deepEqual(await readDesignAgents(root), { minimal: 'orca-session' })
})

test('summarize counts artboards of the sample design', async () => {
  const root = makeRoot()
  const s = await summarize(root, 'sample-alternatives')
  assert.equal(s.artboards, 6)
  assert.equal(s.error, null)
})

test('viewDesignMeta carries versions but no html', async () => {
  const root = makeRoot()
  const v = await viewDesignMeta(root, 'minimal')
  assert.equal(v.artboards.length, 1)
  assert.equal(v.artboards[0]!.html, null)
  assert.ok(v.artboards[0]!.version.length > 0)
})

test('viewArtboard inlines local CSS and images', async () => {
  const root = makeRoot(['minimal'])
  const a = await viewArtboard(root, 'minimal', 'a')
  assert.match(a.html ?? '', /data:image\/png;base64,/)
  assert.match(a.html ?? '', /font:16px system-ui/)
})

// RR2-2 B: a whole-design load hands each rendered page on before it reads the next, so the pages of a design are never
// all held at once outside the bounded render cache.
test('RR2-2: viewDesignMeta hands each page to keep before the next page is read', async () => {
  const root = makeRoot(['sample-alternatives'])
  const dir = path.join(root, 'fishbone-design/sample-alternatives')
  const order: string[] = []
  const view = await viewDesignMeta(root, 'sample-alternatives', (page) => {
    order.push(page.id)
    // Each page kept rewrites the next one: a page read after its predecessor was kept shows the new text.
    if (page.id === 'ledger-mac') writeFileSync(path.join(dir, 'studio-mac.html'), '<html><body><p data-dc-id="x">rewritten</p></body></html>')
  })
  assert.deepEqual(order, view.artboards.map((page) => page.id))
  const studio = await viewArtboard(root, 'sample-alternatives', 'studio-mac')
  assert.equal(view.artboards.find((page) => page.id === 'studio-mac')!.source, studio.source)
  assert.ok(view.artboards.every((page) => page.html === null))
})

test('a workspace reached through a link shows its pages with their files inlined, and exports the shared files they use', async () => {
  const real = makeRoot(['minimal'])
  const dir = path.join(real, 'fishbone-design/minimal')
  mkdirSync(path.join(real, 'fishbone-design/systems'))
  writeFileSync(path.join(real, 'fishbone-design/systems/base.css'), 'body { outline: 3px solid rgb(1, 2, 3); }')
  writeFileSync(path.join(dir, 'extra.css'), 'body { color: rgb(4, 5, 6); }')
  const page = path.join(dir, 'a.html')
  writeFileSync(page, `<link rel="stylesheet" href="extra.css"><link rel="stylesheet" href="../systems/base.css">${readFileSync(page, 'utf8')}`)
  const linked = path.join(mkdtempSync(path.join(tmpdir(), 'dc-link-')), 'ws')
  symlinkSync(real, linked)
  for (const root of [real, linked]) {
    const view = await viewArtboard(root, 'minimal', 'a')
    assert.equal(view.error, null)
    assert.ok(view.html!.includes('rgb(4, 5, 6)'), `the design's own stylesheet is inlined (${root === linked ? 'through the link' : 'directly'})`)
    assert.ok(view.html!.includes('rgb(1, 2, 3)'), 'and the shared one')
    const names = readZip((await exportDesign(root, 'minimal')).zip).map((entry) => entry.name)
    assert.ok(names.includes('minimal/extra.css') && names.includes('minimal/a.html'))
    assert.ok(names.includes('systems/base.css'), 'the shared file travels with the export')
  }
})
