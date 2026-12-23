import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeBareRoot, makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { inlineHtml } from './inline.ts'
import { exportDesign, initCanvas } from './store.ts'
import { resetWorkspaceCache } from './workspace.ts'
import '../shared/protocol.ts'

async function boot(root: string) {
  resetWorkspaceCache()
  return mountWorker(main, { host: mockHost({ results: workspaces({ w1: root }) }) })
}

const isCatchUp = (post: { payload?: unknown }) => JSON.stringify(post.payload) === JSON.stringify({ ws: 'w1', slugs: [], list: true })

const until = async (check: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
}

test('context reports uninitialized without creating files', async () => {
  const root = makeRoot([])
  const worker = await boot(root)
  const ctx = await worker.request('dc.context', { ws: 'w1' })
  assert.equal(ctx.initialized, false)
  assert.equal(existsSync(path.join(root, 'fishbone-design/canvas.design.json')), false)
  await worker.deactivate()
})

test('New design (dc.init) in a bare workspace root creates the canvas (#71)', async () => {
  const root = makeBareRoot()
  const worker = await boot(root)
  assert.deepEqual(await worker.request('dc.init', { ws: 'w1' }), { created: true })
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  await worker.deactivate()
})

test('dc.list replaces an older CLI copy with the plugin\'s bundle, as after a plugin update (T02)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const installed = path.join(root, 'fishbone-design/.canvas/dc.mjs')
  mkdirSync(path.dirname(installed), { recursive: true })
  writeFileSync(installed, '// an older CLI\n')
  const worker = await boot(root)
  await worker.request('dc.list', { ws: 'w1' })
  assert.ok(readFileSync(installed).equals(readFileSync(path.resolve('assets/dc.mjs'))))
  await worker.deactivate()
})

test('dc.import.commit installs the agent CLI into a workspace that lacks it (T02)', async () => {
  const { zip } = await exportDesign(makeRoot(['minimal']), 'minimal')
  const root = makeBareRoot()
  const worker = await boot(root)
  const { id } = await worker.request('dc.import.begin', { ws: 'w1' })
  await worker.request('dc.import.part', { ws: 'w1', id, part: zip.toString('base64') })
  await worker.request('dc.import.commit', { ws: 'w1', id })
  assert.ok(readFileSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')).equals(readFileSync(path.resolve('assets/dc.mjs'))))
  await worker.deactivate()
})

test('New design (dc.init) installs the agent CLI into a workspace that lacks it (T02)', async () => {
  const root = makeRoot([])
  const worker = await boot(root)
  await worker.request('dc.init', { ws: 'w1' })
  assert.ok(readFileSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')).equals(readFileSync(path.resolve('assets/dc.mjs'))))
  await worker.deactivate()
})

test('unknown workspace is invalid_params', async () => {
  const worker = await boot(makeRoot([]))
  await assert.rejects(worker.request('dc.list', { ws: 'nope' }), (e: any) => e.code === 'invalid_params')
  await worker.deactivate()
})

test('artboard chunks reassemble a 2 MiB page', async () => {
  const root = makeRoot(['minimal'])
  // A PNG-sized blob of incompressible bytes, inlined as base64 (~2 MB of text).
  const bytes = Buffer.alloc(1_500_000)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 2654435761) >>> 24
  writeFileSync(path.join(root, 'fishbone-design/minimal/assets/p.png'), bytes)
  const worker = await boot(root)
  let offset = 0
  let joined = ''
  let transfer: string | undefined
  for (;;) {
    const part = await worker.request('dc.artboard', { ws: 'w1', slug: 'minimal', artboardId: 'a', offset, ...(transfer ? { transfer } : {}) })
    transfer = part.transfer
    assert.ok(JSON.stringify(part).length < 1024 * 1024)
    joined += part.chunk
    offset = part.offset
    if (part.done) break
  }
  const file = path.join(root, 'fishbone-design/minimal/a.html')
  const expected = await inlineHtml((await import('node:fs')).readFileSync(file, 'utf8'), file, path.join(root, 'fishbone-design'))
  assert.ok(joined.length > 1_900_000)
  assert.equal(joined, expected.html)
  await worker.deactivate()
})

test('design view reports a broken manifest and recovers', async () => {
  const root = makeRoot(['minimal'])
  const manifest = path.join(root, 'fishbone-design/minimal/design.json')
  const good = (await import('node:fs')).readFileSync(manifest, 'utf8')
  const worker = await boot(root)
  writeFileSync(manifest, '{"version":1,')
  const broken = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.equal(broken.manifest, null)
  assert.match(broken.error ?? '', /JSON/)
  writeFileSync(manifest, good)
  const fixed = await worker.request('dc.design', { ws: 'w1', slug: 'minimal' })
  assert.equal(fixed.manifest?.title, 'Minimal')
  assert.equal(fixed.artboards[0]!.html, null)
  await worker.deactivate()
})

test('a stale move is refused with code conflict', async () => {
  const worker = await boot(makeRoot(['minimal']))
  await assert.rejects(
    worker.request('dc.moveElement', { ws: 'w1', slug: 'minimal', artboardId: 'a', dcId: 'p', style: { translate: '1px 1px' }, expected: 'stale' }),
    (e: any) => e.code === 'conflict'
  )
  await worker.deactivate()
})

test('bad input is invalid_params', async () => {
  const worker = await boot(makeRoot(['minimal']))
  await assert.rejects(worker.request('dc.design', { ws: 'w1', slug: '../etc' } as any), (e: any) => e.code === 'invalid_params')
  await worker.deactivate()
})

test('watch posts a catch-up change once armed, for writes made while FSEvents starts', async () => {
  const worker = await boot(makeRoot(['minimal']))
  await worker.request('dc.watch', { ws: 'w1' })
  await until(() => worker.posts.some(isCatchUp), 2000)
  assert.ok(worker.posts.some(isCatchUp))
  await worker.deactivate()
})

test('watch posts once per burst, naming the design', async () => {
  const root = makeRoot(['minimal'])
  const worker = await boot(root)
  await worker.request('dc.watch', { ws: 'w1' })
  // Wait until FSEvents really delivers (a probe write shows up), however slow it is under load.
  const probe = path.join(root, 'fishbone-design/minimal/probe.txt')
  const seesProbe = () => worker.posts.some((p) => JSON.stringify(p.payload) === JSON.stringify({ ws: 'w1', slugs: ['minimal'], list: false }))
  for (let i = 0; i < 40 && !seesProbe(); i++) {
    writeFileSync(probe, String(i))
    await until(seesProbe, 250)
  }
  assert.ok(seesProbe(), 'the watcher never delivered a probe write')
  await new Promise((r) => setTimeout(r, 400))
  const armed = worker.posts.length
  const page = path.join(root, 'fishbone-design/minimal/a.html')
  for (let i = 0; i < 3; i++) writeFileSync(page, `<p data-dc-id="p">v${i}</p>`)
  writeFileSync(path.join(root, 'fishbone-design/minimal/.!123!a.html'), 'temp')
  await until(() => worker.posts.length > armed)
  await new Promise((r) => setTimeout(r, 400))
  const changes = worker.posts.slice(armed).filter((p) => p.event === 'dc.changed')
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0]!.payload, { ws: 'w1', slugs: ['minimal'], list: false })
  await worker.deactivate()
})

test('dc.version changes when a page changes, without inlining', async () => {
  const root = makeRoot(['minimal'])
  const worker = await boot(root)
  const before = await worker.request('dc.version', { ws: 'w1', slug: 'minimal' })
  await new Promise((r) => setTimeout(r, 20))
  writeFileSync(path.join(root, 'fishbone-design/minimal/a.html'), '<p data-dc-id="p">changed, longer</p>')
  const after = await worker.request('dc.version', { ws: 'w1', slug: 'minimal' })
  assert.notEqual(after.version, before.version)
  await worker.deactivate()
})

async function bootMany(map: Record<string, string>, focused: string | null) {
  resetWorkspaceCache()
  const host = mockHost({
    results: { ...workspaces(map), 'workspace.readContext': focused ? { workspaceId: focused, branch: 'main', displayName: 'x', terminals: [] } : null }
  })
  return mountWorker(main, { host })
}

test('dc.locate finds the workspace whose canvas entry has the document id', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  writeFileSync(path.join(a, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"aaa"}')
  writeFileSync(path.join(b, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"bbb"}')
  const worker = await bootMany({ wa: a, wb: b }, 'wa')
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"bbb"}' }), { ws: 'wb' })
  await worker.deactivate()
})

test('dc.locate prefers the focused workspace when worktrees share the entry', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  for (const r of [a, b]) writeFileSync(path.join(r, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"same"}')
  const worker = await bootMany({ wa: a, wb: b }, 'wb')
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"same"}' }), { ws: 'wb' })
  await worker.deactivate()
})

test('dc.locate matches an entry without id by its text, and gives null when nothing matches', async () => {
  const a = makeRoot([])
  writeFileSync(path.join(a, 'fishbone-design/canvas.design.json'), '{ "version": 1 }\n')
  const worker = await bootMany({ wa: a }, null)
  assert.deepEqual(await worker.request('dc.locate', { text: '{ "version": 1 }\n' }), { ws: 'wa' })
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"zzz"}' }), { ws: null })
  await worker.deactivate()
})

test('a workspace opened at fishbone-design/ itself resolves to the folder above it', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"inner"}')
  const worker = await bootMany({ wd: path.join(root, 'fishbone-design') }, null)
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"inner"}' }), { ws: 'wd' })
  const list = await worker.request('dc.list', { ws: 'wd' })
  assert.deepEqual(list.designs.map((d) => d.slug), ['minimal'])
  await worker.deactivate()
})

test('dc.locate refuses to guess between worktrees when none of them is focused', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  const other = makeRoot([])
  for (const r of [a, b]) writeFileSync(path.join(r, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"shared"}')
  const worker = await bootMany({ wa: a, wb: b, wo: other }, 'wo')
  const out = await worker.request('dc.locate', { text: '{"version":1,"id":"shared"}' })
  assert.equal(out.ws, null)
  assert.deepEqual([...(out.candidates ?? [])].sort(), ['wa', 'wb'])
  await worker.deactivate()
})

test('dc.openManifest opens design.json, and refuses a design folder that links outside fishbone-design/', async () => {
  const root = makeRoot(['minimal'])
  const outside = makeRoot(['minimal'])
  const fs = await import('node:fs')
  fs.rmSync(path.join(root, 'fishbone-design/linked'), { recursive: true, force: true })
  fs.symlinkSync(path.join(outside, 'fishbone-design/minimal'), path.join(root, 'fishbone-design/linked'))
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces({ w1: root }), 'editor.open': { opened: true } } })
  const worker = await mountWorker(main, { host })
  await worker.request('dc.openManifest', { ws: 'w1', slug: 'minimal' })
  assert.equal((host.callsOf('editor.open') as any[])[0].path, 'fishbone-design/minimal/design.json')
  await assert.rejects(worker.request('dc.openManifest', { ws: 'w1', slug: 'linked' }), (e: any) => e.code === 'invalid_params')
  assert.equal(host.callsOf('editor.open').length, 1)
  await worker.deactivate()
})

/** Reads a chunked answer piece by piece, as one load: `first` is its offset-0 piece, already read. */
async function readRest(worker: Awaited<ReturnType<typeof boot>>, name: string, input: Record<string, unknown>, first: any): Promise<string> {
  let joined = first.chunk
  let part = first
  while (!part.done) {
    part = await worker.request(name as never, { ...input, offset: part.offset, ...(first.transfer ? { transfer: first.transfer } : {}) } as never)
    joined += part.chunk
  }
  return joined
}

/** Fills the minimal design's page with ~2 MB of incompressible text, so it travels in several pieces. */
async function bigPage(root: string, fill: number): Promise<string> {
  const bytes = randomBytes(1_500_000)
  const page = `<!doctype html><html><body><p data-dc-id="p">${fill}</p><pre>${bytes.toString('base64')}</pre></body></html>`
  const file = path.join(root, 'fishbone-design/minimal/a.html')
  writeFileSync(file, page)
  return (await inlineHtml(page, file, path.join(root, 'fishbone-design'))).html
}

test('C6: two loads of a page that changes between them each get one whole version, never pieces of both', async () => {
  const root = makeRoot(['minimal'])
  const oldPage = await bigPage(root, 1)
  const worker = await boot(root)
  const input = { ws: 'w1', slug: 'minimal', artboardId: 'a' }
  const firstA = await worker.request('dc.artboard', { ...input, offset: 0 })
  assert.equal(firstA.done, false)
  const newPage = await bigPage(root, 2)
  const firstB = await worker.request('dc.artboard', { ...input, offset: 0 })
  const a = await readRest(worker, 'dc.artboard', input, firstA)
  const b = await readRest(worker, 'dc.artboard', input, firstB)
  assert.ok(a === oldPage || a === newPage ? true : false, `load A is one whole page (${a.length} chars, starts ${JSON.stringify(a.slice(0, 50))})`)
  assert.equal(a, oldPage, 'load A keeps the version it started on')
  assert.equal(b, newPage)
  await worker.deactivate()
})

test('C6: two exports of one design at once each get their own whole zip', async () => {
  const root = makeRoot(['minimal'])
  await bigPage(root, 1)
  const worker = await boot(root)
  const input = { ws: 'w1', slug: 'minimal' }
  const firstA = await worker.request('dc.export', { ...input, offset: 0 })
  assert.equal(firstA.done, false)
  await bigPage(root, 2)
  const firstB = await worker.request('dc.export', { ...input, offset: 0 })
  const a = await readRest(worker, 'dc.export', input, firstA)
  const b = await readRest(worker, 'dc.export', input, firstB)
  const { readZip } = await import('./zip.ts')
  const page = (base64: string) => readZip(Buffer.from(base64, 'base64')).find((entry) => entry.name.endsWith('a.html'))!.data.toString('utf8')
  assert.match(page(a), /data-dc-id="p">1</, 'export A holds the page as it was when A began')
  assert.match(page(b), /data-dc-id="p">2</)
  await worker.deactivate()
})

test('C6: a piece asked for by a transfer the worker no longer has says so, rather than serving another render', async () => {
  const root = makeRoot(['minimal'])
  await bigPage(root, 1)
  const worker = await boot(root)
  const part = await worker.request('dc.artboard', { ws: 'w1', slug: 'minimal', artboardId: 'a', offset: 262_144, transfer: 'gone' } as never)
  assert.equal(part.chunk, '')
  assert.equal(part.done, false)
  assert.notEqual(part.transfer, 'gone', 'the reader sees a different transfer and starts over')
  await worker.deactivate()
})

test('a removed workspace leaves no watch behind (#74)', async () => {
  const root = makeRoot(['minimal'])
  const worker = await boot(root)
  await worker.request('dc.watch', { ws: 'w1' })
  const page = path.join(root, 'fishbone-design/minimal/a.html')
  const delivered = () => worker.posts.some((p) => p.event === 'dc.changed' && JSON.stringify(p.payload) === JSON.stringify({ ws: 'w1', slugs: ['minimal'], list: false }))
  for (let i = 0; i < 40 && !delivered(); i++) {
    writeFileSync(page, `<p data-dc-id="p">probe ${i}</p>`)
    await until(delivered, 250)
  }
  try {
    assert.ok(delivered(), 'the watcher never delivered a write')
    await worker.emit('workspace.removed', { workspaceId: 'w1', workspaceListId: 'w1', kind: 'worktree', path: root })
    const armed = worker.posts.length
    writeFileSync(page, '<p data-dc-id="p">after the removal</p>')
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(worker.posts.slice(armed).filter((p) => p.event === 'dc.changed').length, 0)
  } finally {
    await worker.deactivate()
  }
})

test('dc.locate never matches a canvas entry in the folder of a workspace on another host (#72)', async () => {
  const local = makeRoot([])
  const remote = makeRoot([])
  writeFileSync(path.join(remote, 'fishbone-design/canvas.design.json'), '{"version":1,"id":"rrr"}')
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'wr', kind: 'worktree', name: 'remote', project: 'p', projectId: 'p1', path: remote, branch: 'main', hostId: 'ssh:devbox' },
          { id: 'wl', kind: 'folder', name: 'local', project: null, projectId: null, path: local, branch: null, hostId: null },
        ],
        truncated: false,
      },
      'workspace.readContext': null,
    },
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('dc.locate', { text: '{"version":1,"id":"rrr"}' }), { ws: null })
  await worker.deactivate()
})

test('dc.resizeArtboard saves a width, and a width outside 160 to 4096 or an unknown artboard is refused (T08)', async () => {
  const root = makeRoot(['minimal'])
  const file = path.join(root, 'fishbone-design/minimal/design.json')
  const id = JSON.parse(readFileSync(file, 'utf8')).artboards[0].id
  const worker = await boot(root)
  await worker.request('dc.resizeArtboard', { ws: 'w1', slug: 'minimal', artboardId: id, width: 600 })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).artboards[0].width, 600)
  const kept = readFileSync(file, 'utf8')
  await assert.rejects(worker.request('dc.resizeArtboard', { ws: 'w1', slug: 'minimal', artboardId: id, width: 100 }))
  await assert.rejects(worker.request('dc.resizeArtboard', { ws: 'w1', slug: 'minimal', artboardId: id, width: 5000 }))
  await assert.rejects(worker.request('dc.resizeArtboard', { ws: 'w1', slug: 'minimal', artboardId: 'missing', width: 400 }))
  await assert.rejects(worker.request('dc.resizeArtboard', { ws: 'w1', slug: '../x', artboardId: id, width: 400 }))
  assert.equal(readFileSync(file, 'utf8'), kept)
  await worker.deactivate()
})
