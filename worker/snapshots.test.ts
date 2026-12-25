// Snapshots (T13): the pages kept before each request, and put back on request.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { listSnapshots, restoreSnapshot, SNAPSHOT_KEEP, SNAPSHOT_MAX_BYTES, snapshotBefore, snapshotPage, snapshotView, takeSnapshot } from './snapshots.ts'
import { designUpdatedAt, designVersion, exportDesign, exportDesignHtml, importDesign, initCanvas, viewArtboard } from './store.ts'
import { listFacts, forgetFacts } from './facts.ts'
import { closeAll, watchRoot } from './watch.ts'
import { resetWorkspaceCache } from './workspace.ts'
import { migrateCanvas } from './paths.ts'
import { readZip } from './zip.ts'
import '../shared/protocol.ts'

const T0 = Date.UTC(2026, 0, 2, 3, 4, 5)
const design = (root: string, ...more: string[]) => path.join(root, 'fishbone-design/minimal', ...more)
const snapshotsOf = (root: string) => (existsSync(design(root, '.snapshots')) ? readdirSync(design(root, '.snapshots')).filter((name) => /^\d/.test(name)).sort() : [])
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function boot(root: string, agents: () => unknown[] = () => [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1', stateStartedAt: 0 }]) {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces({ w1: root }),
      'workspace.readContext': () => ({ workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: agents().map((row: any) => ({ id: row.terminalId })) }),
      'agents.list': () => ({ agents: agents() }),
      'terminal.sendText': { accepted: true },
    },
  })
  return { host, worker: await mountWorker(main, { host }) }
}

test('a request that asks for a change keeps the pages as they were, for each of those kinds and no other (T13)', async () => {
  const root = makeRoot(['minimal'])
  const { worker } = await boot(root)
  for (const [n, kind] of (['comments', 'tweaks', 'apply-tweaks', 'fix'] as const).entries()) {
    writeFileSync(design(root, 'a.html'), `<h1 data-dc-id="t">Version ${n}</h1>`)
    const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind, text: 'Please change it' })
    assert.equal(out.snapshotFailed, undefined)
    assert.equal(snapshotsOf(root).length, n + 1, kind)
    const newest = snapshotsOf(root).at(-1)!
    assert.equal(readFileSync(design(root, '.snapshots', newest, 'a.html'), 'utf8'), `<h1 data-dc-id="t">Version ${n}</h1>`)
    const meta = JSON.parse(readFileSync(design(root, '.snapshots', newest, 'meta.json'), 'utf8'))
    assert.equal(meta.kind, kind)
    assert.deepEqual(meta.requests, [path.basename(out.request)])
  }
  // A brief for a new design is about no design yet.
  writeFileSync(design(root, 'a.html'), '<p>other</p>')
  await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'A brief' })
  assert.equal(snapshotsOf(root).length, 4)
  await worker.deactivate()
})

test('the snapshot holds design.json, every page and the tweak files, and a label that says what was sent (T13)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'tweaks.json'), '{"version":1,"values":{}}')
  writeFileSync(design(root, 'tweaks.css'), ':root{}')
  const body = 'Pin #1 (c-aaaaaaaaaaaa): bigger\n\nPin #2 (c-bbbbbbbbbbbb): smaller'
  const outcome = await snapshotBefore(root, 'minimal', 'comments', body, T0)
  assert.equal(outcome.status, 'kept')
  const id = snapshotsOf(root)[0]!
  assert.deepEqual(readdirSync(design(root, '.snapshots', id)).sort(), ['a.html', 'design.json', 'files', 'meta.json', 'tweaks.css', 'tweaks.json'])
  const [info] = await listSnapshots(root, 'minimal')
  assert.equal(info!.kind, 'comments')
  assert.equal(info!.pages, 1)
  assert.equal(info!.at, T0)
  assert.match(info!.label, /^Before /)
})

test('nothing is copied when the files equal the newest snapshot (T13)', async () => {
  const root = makeRoot(['minimal'])
  const first = await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)
  const again = await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0 + 5000)
  assert.equal(first.status, 'kept')
  assert.equal(again.status, 'unchanged')
  assert.equal(again.status === 'unchanged' && again.id, first.status === 'kept' && first.id)
  assert.equal(snapshotsOf(root).length, 1)
  writeFileSync(design(root, 'a.html'), '<p>changed</p>')
  assert.equal((await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0 + 9000)).status, 'kept')
  assert.equal(snapshotsOf(root).length, 2)
})

test('the newest 20 are kept, the oldest go first (T13)', async () => {
  const root = makeRoot(['minimal'])
  for (let n = 0; n < SNAPSHOT_KEEP + 5; n++) {
    writeFileSync(design(root, 'a.html'), `<p>${n}</p>`)
    await takeSnapshot(root, 'minimal', 'fix', `Before ${n}`, T0 + n * 1000)
  }
  const kept = await listSnapshots(root, 'minimal')
  assert.equal(kept.length, SNAPSHOT_KEEP)
  assert.equal(kept[0]!.label, `Before ${SNAPSHOT_KEEP + 4}`)
  assert.equal(kept.at(-1)!.label, 'Before 5')
})

test('together the snapshots stay under 50 MB, the oldest going first, and the newest always stays (T13)', async () => {
  const root = makeRoot(['minimal'])
  const big = (mark: string) => `<p>${mark}</p>${'x'.repeat(18 * 1024 * 1024)}`
  for (let n = 0; n < 4; n++) {
    writeFileSync(design(root, 'a.html'), big(String(n)))
    assert.equal((await takeSnapshot(root, 'minimal', 'fix', `Before ${n}`, T0 + n * 1000)).status, 'kept')
  }
  const kept = await listSnapshots(root, 'minimal')
  assert.deepEqual(kept.map((one) => one.label), ['Before 3', 'Before 2'])
  assert.ok(SNAPSHOT_MAX_BYTES > 2 * 18 * 1024 * 1024)
})

test('pages too big for one snapshot are not copied: the request goes on and the person is told (T13)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'a.html'), 'x'.repeat(SNAPSHOT_MAX_BYTES / 2 + 10))
  writeFileSync(design(root, 'b.html'), 'y'.repeat(SNAPSHOT_MAX_BYTES / 2 + 10))
  const outcome = await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0)
  assert.equal(outcome.status, 'failed')
  assert.equal(snapshotsOf(root).length, 0)
})

test('a snapshot that cannot be kept never blocks the request, which says so (T13)', async () => {
  const root = makeRoot(['minimal'])
  // .snapshots is a file, so no folder can be made in it.
  writeFileSync(design(root, '.snapshots'), 'in the way')
  const { host, worker } = await boot(root)
  const out = await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Fix the title' })
  assert.equal(out.snapshotFailed, true)
  assert.equal(readFileSync(path.join(root, out.request), 'utf8'), 'Fix the title\n')
  assert.equal((host.callsOf('terminal.sendText') as unknown[]).length, 1)
  await worker.deactivate()
})

test('a snapshot is invisible to the version, the listing, the export and the watcher (T13)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const version = await designVersion(root, 'minimal')
  const updated = await designUpdatedAt(root, 'minimal')
  forgetFacts()
  const [before] = await listFacts(root, ['minimal'])
  const events: string[] = []
  const stop = watchRoot(root, (paths) => events.push(...paths))
  await wait(1200)
  events.length = 0
  await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', Date.now() + 60_000)
  await wait(700)
  stop()
  closeAll()
  assert.deepEqual(events, [])
  assert.equal(await designVersion(root, 'minimal'), version)
  assert.equal(await designUpdatedAt(root, 'minimal'), updated)
  assert.equal((await listFacts(root, ['minimal']))[0], before, 'the listing keeps what it read')
  const names = readZip((await exportDesign(root, 'minimal')).zip, { maxEntries: 100, maxBytes: 1e8 }).map((entry) => entry.name)
  assert.ok(names.length > 0 && names.every((name) => !name.includes('.snapshots')), names.join(','))
})

test('a design with snapshots goes to the trash with them, and an older canvas folder still moves (T13)', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0)
  const { worker } = await boot(root)
  const { trashedTo } = await worker.request('dc.trash', { ws: 'w1', slug: 'minimal' })
  assert.ok(readdirSync(path.join(root, trashedTo, '.snapshots')).some((name) => /^\d/.test(name)))
  await worker.deactivate()

  const older = makeRoot(['minimal'])
  await initCanvas(older)
  await takeSnapshot(older, 'minimal', 'fix', 'Before a fix', T0)
  const { renameSync } = await import('node:fs')
  renameSync(path.join(older, 'fishbone-design'), path.join(older, 'orcanvas'))
  assert.deepEqual(await migrateCanvas(older, older), { moved: true, from: 'orcanvas' })
  assert.ok(existsSync(path.join(older, 'fishbone-design/minimal/.snapshots')))
})

test('an exported design does not bring snapshots into another workspace, and an import ignores ones a zip carries (T13)', async () => {
  const root = makeRoot(['minimal'])
  await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0)
  const { zip } = await exportDesign(root, 'minimal')
  const other = makeRoot([])
  await importDesign(other, zip)
  assert.equal(existsSync(path.join(other, 'fishbone-design/minimal/.snapshots')), false)
})

// ---- Restore ----

async function twoVersions(root: string) {
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">Before</h1>')
  const first = await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)
  assert.equal(first.status, 'kept')
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">After</h1>')
  return (first as { id: string }).id
}

test('restore puts the pages back, snapshots the current ones first and leaves comments alone (T13)', async () => {
  const root = makeRoot(['minimal'])
  const id = await twoVersions(root)
  writeFileSync(design(root, 'comments.json'), '{"version":1,"nextNumber":1,"comments":[]}')
  writeFileSync(design(root, 'tweaks.json'), '{"version":1,"values":{}}')
  writeFileSync(design(root, 'tweaks.css'), ':root{}')
  const result = await restoreSnapshot(root, 'minimal', id, T0 + 60_000)
  assert.deepEqual(result.artboards, ['a'])
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">Before</h1>')
  // The snapshot had no tweak files, so the pages it held did not look like that.
  assert.equal(existsSync(design(root, 'tweaks.json')), false)
  assert.equal(existsSync(design(root, 'tweaks.css')), false)
  assert.equal(readFileSync(design(root, 'comments.json'), 'utf8'), '{"version":1,"nextNumber":1,"comments":[]}')
  const kept = await listSnapshots(root, 'minimal')
  const undo = kept.find((one) => one.id === result.before)!
  assert.equal(undo.label, 'Before restoring')
  assert.equal(readFileSync(design(root, '.snapshots', undo.id, 'a.html'), 'utf8'), '<h1 data-dc-id="t">After</h1>')
  assert.deepEqual(readdirSync(design(root)).filter((name) => name.includes('.tmp')), [])
  // Going back again is the same.
  await restoreSnapshot(root, 'minimal', undo.id, T0 + 120_000)
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">After</h1>')
})

test('restore is all or nothing: one that stops halfway puts every file back (T13)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'b.html'), '<p>b before</p>')
  writeFileSync(design(root, 'design.json'), JSON.stringify({ version: 1, title: 'Two', kind: 'other', artboards: [{ id: 'a', title: 'A', file: 'a.html', width: 390 }, { id: 'b', title: 'B', file: 'b.html', width: 390 }] }))
  const id = await twoVersions(root)
  writeFileSync(design(root, 'b.html'), '<p>b after</p>')
  writeFileSync(design(root, 'design.json'), JSON.stringify({ version: 1, title: 'Renamed', kind: 'other', artboards: [{ id: 'a', title: 'A', file: 'a.html', width: 390 }] }))
  const files = () => ['a.html', 'b.html', 'design.json'].map((name) => readFileSync(design(root, name), 'utf8'))
  const was = files()
  let replaced = 0
  await assert.rejects(
    restoreSnapshot(root, 'minimal', id, T0 + 60_000, () => {
      if (++replaced === 2) throw new Error('disk gone')
    }),
    /They are as they were/,
  )
  assert.deepEqual(files(), was)
  assert.deepEqual(readdirSync(design(root, '.snapshots')).filter((name) => name.startsWith('.restore-')), [])
})

test('a snapshot that is not whole is refused before anything changes (T13)', async () => {
  const root = makeRoot(['minimal'])
  const id = await twoVersions(root)
  const { rmSync } = await import('node:fs')
  rmSync(design(root, '.snapshots', id, 'a.html'))
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 1000), /missing a\.html/)
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">After</h1>')
  assert.equal(snapshotsOf(root).length, 1, 'no "before restoring" snapshot was made for a restore that did not start')
})

test('a made-up snapshot id, a path, or a link to another folder reads and writes nothing outside .snapshots (T13)', async () => {
  const root = makeRoot(['minimal'])
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  writeFileSync(path.join(outside, 'design.json'), '{"version":1,"title":"Evil","kind":"other","artboards":[{"id":"a","title":"A","file":"a.html","width":390}]}')
  writeFileSync(path.join(outside, 'a.html'), 'SECRET')
  const id = await twoVersions(root)
  const folder = design(root, '.snapshots')
  // A snapshot folder that is a link out, named like a real one.
  symlinkSync(outside, path.join(folder, '20990101-000000-000'))
  for (const bad of ['../../../x', '..', '.', '20990101-000000-000', '20990101-000000-001', 'meta.json', id + '/../' + id, '']) {
    await assert.rejects(snapshotView(root, 'minimal', bad), /gone|Invalid/i)
    await assert.rejects(snapshotPage(root, 'minimal', bad, 'a'), /gone/)
    await assert.rejects(restoreSnapshot(root, 'minimal', bad, T0 + 1000), /gone/)
  }
  assert.deepEqual((await listSnapshots(root, 'minimal')).map((one) => one.id), [id])
  assert.equal(readFileSync(path.join(outside, 'a.html'), 'utf8'), 'SECRET')
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">After</h1>')
})

test('a link inside a snapshot is never followed: the page shows an error and a restore is refused (T13)', async () => {
  const root = makeRoot(['minimal'])
  const secret = path.join(mkdtempSync(path.join(tmpdir(), 'dc-outside-')), 'secret.html')
  writeFileSync(secret, '<p>SECRET</p>')
  const id = await twoVersions(root)
  const page = design(root, '.snapshots', id, 'a.html')
  const { rmSync } = await import('node:fs')
  rmSync(page)
  symlinkSync(secret, page)
  const view = await snapshotPage(root, 'minimal', id, 'a')
  assert.equal(view.html, null)
  assert.ok(view.error)
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 1000))
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">After</h1>')
  assert.equal(readFileSync(secret, 'utf8'), '<p>SECRET</p>')
  assert.ok(lstatSync(design(root, '.snapshots', id, 'a.html')).isSymbolicLink())
})

test('a snapshot page is inlined as the page was, with the snapshot\'s own tweaks.css (T13)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'a.html'), '<link rel="stylesheet" href="tweaks.css"><link rel="stylesheet" href="style.css"><p data-dc-id="p">Hi</p>')
  writeFileSync(design(root, 'tweaks.css'), ':root{--old:1}')
  const first = await takeSnapshot(root, 'minimal', 'tweaks', 'Before tweaks', T0)
  writeFileSync(design(root, 'tweaks.css'), ':root{--new:2}')
  const view = await snapshotPage(root, 'minimal', (first as { id: string }).id, 'a')
  assert.match(view.html!, /--old:1/)
  assert.ok(!/--new:2/.test(view.html!))
  assert.match(view.html!, /data-dc-href="style.css"/)
  const meta = await snapshotView(root, 'minimal', (first as { id: string }).id)
  assert.equal(meta.artboards[0]!.html, null)
  assert.equal(meta.artboards[0]!.source, view.source)
})

// ---- Through the worker ----

test('dc.snapshots, dc.snapshot.artboard and dc.snapshot.restore answer through the worker; the restore names the "before" snapshot (T13)', async () => {
  const root = makeRoot(['minimal'])
  const id = await twoVersions(root)
  const { worker } = await boot(root)
  const listed = await worker.request('dc.snapshots', { ws: 'w1', slug: 'minimal' })
  assert.deepEqual(listed.snapshots.map((one) => one.id), [id])
  const piece = await worker.request('dc.snapshot.artboard', { ws: 'w1', slug: 'minimal', snapshot: id, artboardId: 'a', offset: 0 })
  assert.match(piece.chunk, /Before/)
  assert.equal(piece.done, true)
  await assert.rejects(worker.request('dc.snapshot.design', { ws: 'w1', slug: 'minimal', snapshot: '../../x' }), (e: any) => e.code === 'invalid_params')
  const out = await worker.request('dc.snapshot.restore', { ws: 'w1', slug: 'minimal', snapshot: id })
  assert.equal(out.restored, 1)
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<h1 data-dc-id="t">Before</h1>')
  await worker.deactivate()
})

test('a restore is refused while an agent is in the middle of a turn on the design, and nothing changes (T13)', async () => {
  const root = makeRoot(['minimal'])
  let state = 'waiting'
  let since = 0
  const { worker } = await boot(root, () => [{ terminalId: 't1', title: 'Claude', agent: 'claude', state, sessionId: 's1', stateStartedAt: since }])
  writeFileSync(design(root, 'a.html'), '<p>Before</p>')
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'Change it' })
  const id = (await worker.request('dc.snapshots', { ws: 'w1', slug: 'minimal' })).snapshots[0]!.id
  writeFileSync(design(root, 'a.html'), '<p>After</p>')
  state = 'working'
  since = Date.now()
  await assert.rejects(
    worker.request('dc.snapshot.restore', { ws: 'w1', slug: 'minimal', snapshot: id }),
    (e: any) => e.code === 'conflict' && /working on this design/.test(e.message),
  )
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<p>After</p>')
  state = 'waiting'
  since = Date.now() + 1000
  await worker.request('dc.snapshot.restore', { ws: 'w1', slug: 'minimal', snapshot: id })
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<p>Before</p>')
  await worker.deactivate()
})

test('after a restore the listing reads the restored design, not what it kept (T13)', async () => {
  const root = makeRoot(['minimal'])
  const spec = (title: string) => JSON.stringify({ version: 1, title, kind: 'other', artboards: [{ id: 'a', title: 'A', file: 'a.html', width: 390 }] })
  writeFileSync(design(root, 'design.json'), spec('Old title'))
  const first = await takeSnapshot(root, 'minimal', 'fix', 'Before a fix', T0)
  writeFileSync(design(root, 'design.json'), spec('New title'))
  assert.equal((await listFacts(root, ['minimal']))[0]!.summary.title, 'New title')
  const { worker } = await boot(root)
  await worker.request('dc.snapshot.restore', { ws: 'w1', slug: 'minimal', snapshot: (first as { id: string }).id })
  assert.equal((await listFacts(root, ['minimal']))[0]!.summary.title, 'Old title')
  assert.equal((await worker.request('dc.list', { ws: 'w1' })).designs[0]!.title, 'Old title')
  await worker.deactivate()
})

test('a page that has not changed since the snapshot has the same source as the live page, so the look does not mark it (T13 review)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">Same</h1>')
  const kept = (await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)) as { id: string }
  const live = await viewArtboard(root, 'minimal', 'a')
  assert.equal((await snapshotView(root, 'minimal', kept.id)).artboards[0]!.source, live.source)
  assert.equal((await snapshotPage(root, 'minimal', kept.id, 'a')).source, live.source)
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">Changed</h1>')
  assert.notEqual((await snapshotView(root, 'minimal', kept.id)).artboards[0]!.source, (await viewArtboard(root, 'minimal', 'a')).source)
})

test('the HTML export reads nothing from .snapshots, even for a page that links into it (T13 review)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">Kept then</h1>')
  const kept = (await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)) as { id: string }
  writeFileSync(design(root, '.snapshots', kept.id, 'old.css'), 'h1 { color: SNAPSHOT_SECRET }')
  writeFileSync(design(root, 'a.html'), `<link rel="stylesheet" href=".snapshots/${kept.id}/old.css"><h1 data-dc-id="t">Now</h1>`)
  const { html } = await exportDesignHtml(root, 'minimal')
  assert.ok(html.includes('Now'))
  assert.ok(!html.includes('SNAPSHOT_SECRET'))
  assert.ok(!html.includes('Kept then'))
})

// ---- The files the pages use (T18) ----

const page2 = (...hrefs: string[]) => `<!doctype html><html><head>${hrefs.map((h) => `<link rel="stylesheet" href="${h}">`).join('')}</head><body><h1 data-dc-id="t">Hi</h1></body></html>`
const specOf = (...files: string[]) => JSON.stringify({ version: 1, title: 'T', kind: 'other', artboards: files.map((file, n) => ({ id: `p${n}`, title: `P${n}`, file, width: 390 })) })
const heldIn = (root: string, id: string, ...more: string[]) => design(root, '.snapshots', id, 'files', ...more)
const idOf = (outcome: { status: string; id?: string }) => (outcome as { id: string }).id

/** A design with two pages that share panel.css (which imports base/tokens.css), a script, an image in a subfolder and a file outside the design. */
function richDesign(root: string) {
  mkdirSync(design(root, 'css/deep'), { recursive: true })
  mkdirSync(design(root, 'img'), { recursive: true })
  mkdirSync(path.join(root, 'fishbone-design/systems'), { recursive: true })
  writeFileSync(path.join(root, 'fishbone-design/systems/brand.css'), 'body{color:#111}')
  writeFileSync(design(root, 'design.json'), specOf('a.html', 'b.html'))
  writeFileSync(design(root, 'a.html'), `<link rel="stylesheet" href="panel.css"><link rel="stylesheet" href="../systems/brand.css"><script src="css/deep/app.js"></script><img src="img/logo.png"><p data-dc-id="t">A</p>`)
  writeFileSync(design(root, 'b.html'), page2('panel.css') + '<img src="img/logo.png">')
  writeFileSync(design(root, 'panel.css'), '@import "css/tokens.css"; h1{color:var(--c)}')
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:red}')
  writeFileSync(design(root, 'css/deep/app.js'), 'console.log(1)')
  writeFileSync(design(root, 'img/logo.png'), Buffer.from([1, 2, 3, 4]))
  writeFileSync(design(root, 'unused.css'), 'x{}')
  mkdirSync(design(root, '.hidden'), { recursive: true })
}

test('a snapshot keeps the stylesheets, imports, scripts and images the pages use, at their paths, and not what is outside the design or unused (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const out = await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)
  assert.equal(out.status, 'kept')
  const id = idOf(out)
  const kept: string[] = []
  const walk = (dir: string, prefix = '') => {
    for (const e of readdirSync(dir, { withFileTypes: true })) e.isDirectory() ? walk(path.join(dir, e.name), `${prefix}${e.name}/`) : kept.push(prefix + e.name)
  }
  walk(heldIn(root, id))
  assert.deepEqual(kept.sort(), ['css/deep/app.js', 'css/tokens.css', 'img/logo.png', 'panel.css'])
  assert.equal(readFileSync(heldIn(root, id, 'css/tokens.css'), 'utf8'), ':root{--c:red}')
  const [info] = await listSnapshots(root, 'minimal')
  assert.equal(info!.pages, 2)
  assert.equal(info!.skipped, undefined)
})

test('a file whose bytes equal the previous snapshot is a hard link to it, and the size count does not count it twice (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  writeFileSync(design(root, 'img/logo.png'), Buffer.alloc(6 * 1024 * 1024, 7))
  const ids: string[] = []
  // 12 snapshots of a 6 MB image would be 72 MB if each held a copy; only the page text changes between them.
  for (let n = 0; n < 12; n++) {
    writeFileSync(design(root, 'b.html'), page2('panel.css') + `<img src="img/logo.png"><p>${n}</p>`)
    const out = await takeSnapshot(root, 'minimal', 'fix', `Before ${n}`, T0 + n * 1000)
    assert.equal(out.status, 'kept')
    ids.push(idOf(out))
  }
  assert.equal((await listSnapshots(root, 'minimal')).length, 12, 'none went for size')
  const first = lstatSync(heldIn(root, ids[0]!, 'img/logo.png'))
  assert.equal(lstatSync(heldIn(root, ids[11]!, 'img/logo.png')).ino, first.ino)
  assert.equal(first.nlink, 12)
  // Changing the image breaks the sharing for that snapshot and later ones only.
  writeFileSync(design(root, 'img/logo.png'), Buffer.alloc(6 * 1024 * 1024, 9))
  const next = idOf(await takeSnapshot(root, 'minimal', 'fix', 'Before images', T0 + 99_000))
  assert.notEqual(lstatSync(heldIn(root, next, 'img/logo.png')).ino, first.ino)
  assert.equal(readFileSync(heldIn(root, ids[0]!, 'img/logo.png'))[0], 7)
})

test('the oldest snapshot goes when distinct files pass 50 MB, and a shared file goes only with the last snapshot holding it (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const img = (byte: number) => writeFileSync(design(root, 'img/logo.png'), Buffer.alloc(9 * 1024 * 1024, byte))
  const ids: string[] = []
  for (let n = 0; n < 7; n++) {
    img(n + 1)
    ids.push(idOf(await takeSnapshot(root, 'minimal', 'fix', `Before ${n}`, T0 + n * 1000)))
  }
  // 7 x 9 MB of different bytes is 63 MB: the two oldest went.
  const left = (await listSnapshots(root, 'minimal')).map((one) => one.label)
  assert.deepEqual(left, ['Before 6', 'Before 5', 'Before 4', 'Before 3', 'Before 2'])
})

test('a file too large to keep is left out, named in meta.json and the listing, and a restore leaves it as it is (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  writeFileSync(design(root, 'a.html'), `<link rel="stylesheet" href="panel.css"><video src="media/hero.mp4"></video><p data-dc-id="t">A</p>`)
  mkdirSync(design(root, 'media'))
  writeFileSync(design(root, 'media/hero.mp4'), Buffer.alloc(10 * 1024 * 1024 + 1, 1))
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  assert.deepEqual(JSON.parse(readFileSync(design(root, '.snapshots', id, 'meta.json'), 'utf8')).skipped, ['media/hero.mp4'])
  assert.equal(existsSync(heldIn(root, id, 'media/hero.mp4')), false)
  assert.deepEqual((await listSnapshots(root, 'minimal'))[0]!.skipped, ['media/hero.mp4'])
  writeFileSync(design(root, 'media/hero.mp4'), 'newer')
  writeFileSync(design(root, 'panel.css'), 'h1{color:blue}')
  await restoreSnapshot(root, 'minimal', id, T0 + 60_000)
  assert.equal(readFileSync(design(root, 'media/hero.mp4'), 'utf8'), 'newer')
  assert.equal(readFileSync(design(root, 'panel.css'), 'utf8'), '@import "css/tokens.css"; h1{color:var(--c)}')
  // The same files and the same left-out file: nothing new is kept.
  assert.equal((await takeSnapshot(root, 'minimal', 'fix', 'x', T0 + 120_000)).status, 'kept', 'the restore left a different hero.mp4, so this is new')
})

test('"nothing is copied when the files equal the newest" also looks at the files the pages use (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const first = await takeSnapshot(root, 'minimal', 'fix', 'a', T0)
  assert.equal((await takeSnapshot(root, 'minimal', 'fix', 'b', T0 + 1000)).status, 'unchanged')
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:blue}')
  const second = await takeSnapshot(root, 'minimal', 'fix', 'c', T0 + 2000)
  assert.equal(second.status, 'kept', 'only an imported stylesheet changed')
  assert.notEqual(idOf(second), idOf(first))
  assert.equal(readFileSync(heldIn(root, idOf(second), 'css/tokens.css'), 'utf8'), ':root{--c:blue}')
  // A file the pages stopped using does not make a difference either way.
  writeFileSync(design(root, 'unused.css'), 'y{}')
  assert.equal((await takeSnapshot(root, 'minimal', 'fix', 'd', T0 + 3000)).status, 'unchanged')
})

test('a page that changed only through its stylesheet shows the snapshot\'s stylesheet and is reported as different, its text unchanged (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  const unchanged = await snapshotView(root, 'minimal', id)
  assert.equal(unchanged.filesDiffer, undefined)
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:blue}')
  writeFileSync(design(root, 'unused.css'), 'z{}')
  const view = await snapshotView(root, 'minimal', id)
  const live = await viewArtboard(root, 'minimal', 'p0')
  assert.equal(view.artboards[0]!.source, live.source, 'source stays the page\'s own text')
  assert.deepEqual(view.filesDiffer, ['p0', 'p1'])
  assert.equal(view.artboards[0]!.version, unchanged.artboards[0]!.version, 'the snapshot\'s own page and files did not change')
  const shown = await snapshotPage(root, 'minimal', id, 'p0')
  assert.match(shown.html!, /--c:red/)
  assert.ok(!/--c:blue/.test(shown.html!))
  assert.equal(shown.version, view.artboards[0]!.version)
  // The shared file outside the design is the live one.
  writeFileSync(path.join(root, 'fishbone-design/systems/brand.css'), 'body{color:#abc}')
  assert.match((await snapshotPage(root, 'minimal', id, 'p0')).html!, /#abc/)
  // Page a uses the image and script; a changed script marks only the page that uses it.
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:red}')
  writeFileSync(design(root, 'css/deep/app.js'), 'console.log(2)')
  assert.deepEqual((await snapshotView(root, 'minimal', id)).filesDiffer, ['p0'])
  // A snapshot that kept another stylesheet is another version of the page, so the canvas draws it again.
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:blue}')
  const other = idOf(await takeSnapshot(root, 'minimal', 'fix', 'Later', T0 + 5000))
  assert.notEqual((await snapshotView(root, 'minimal', other)).artboards[0]!.version, unchanged.artboards[0]!.version)
})

test('a snapshot page reads only the kept files it uses, not every one (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  // A kept file no page uses (made up in the folder) that cannot be read: if the page read everything it would fail.
  writeFileSync(heldIn(root, id, 'extra.css'), 'x{}')
  const { chmodSync } = await import('node:fs')
  chmodSync(heldIn(root, id, 'extra.css'), 0)
  const shown = await snapshotPage(root, 'minimal', id, 'p1')
  assert.equal(shown.error, null)
  assert.match(shown.html!, /--c:red/)
  chmodSync(heldIn(root, id, 'extra.css'), 0o644)
})

test('restore puts the stylesheets and other kept files back with the pages, and "Before restoring" keeps the current ones first (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  writeFileSync(design(root, 'panel.css'), 'h1{color:green}')
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:blue}')
  writeFileSync(design(root, 'b.html'), page2('panel.css') + '<p>changed</p>')
  rmSync(design(root, 'img'), { recursive: true })
  writeFileSync(design(root, 'later.css'), 'later{}')
  const result = await restoreSnapshot(root, 'minimal', id, T0 + 60_000)
  assert.equal(readFileSync(design(root, 'panel.css'), 'utf8'), '@import "css/tokens.css"; h1{color:var(--c)}')
  assert.equal(readFileSync(design(root, 'css/tokens.css'), 'utf8'), ':root{--c:red}')
  assert.deepEqual([...readFileSync(design(root, 'img/logo.png'))], [1, 2, 3, 4])
  assert.equal(readFileSync(design(root, 'later.css'), 'utf8'), 'later{}', 'a file that is not in the snapshot is left alone')
  assert.equal(readFileSync(heldIn(root, result.before, 'panel.css'), 'utf8'), 'h1{color:green}')
  // And going back is the same.
  await restoreSnapshot(root, 'minimal', result.before, T0 + 120_000)
  assert.equal(readFileSync(design(root, 'panel.css'), 'utf8'), 'h1{color:green}')
  // The "before" snapshot had no img/, and a file that is not in a snapshot is left alone.
  assert.ok(existsSync(design(root, 'img/logo.png')))
})

test('a restore that stops partway puts the kept files, the folders it made and the pages back (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  writeFileSync(design(root, 'panel.css'), 'h1{color:green}')
  writeFileSync(design(root, 'a.html'), page2('panel.css') + '<p>changed</p>')
  rmSync(design(root, 'img'), { recursive: true })
  const names = ['panel.css', 'a.html', 'design.json']
  const was = () => names.map((name) => readFileSync(design(root, name), 'utf8'))
  const before = was()
  for (const failAt of [1, 3, 5]) {
    let n = 0
    await assert.rejects(
      restoreSnapshot(root, 'minimal', id, T0 + 60_000 + failAt, () => {
        if (++n === failAt) throw new Error('disk gone')
      }),
      /They are as they were/,
    )
    assert.deepEqual(was(), before, `failing at file ${failAt}`)
    assert.equal(existsSync(design(root, 'img')), false)
    assert.equal(readFileSync(design(root, 'css/tokens.css'), 'utf8'), ':root{--c:red}')
  }
  assert.deepEqual(readdirSync(design(root, '.snapshots')).filter((name) => name.startsWith('.restore-')), [])
})

test('a link or a made-up name in a snapshot\'s files cannot make a restore write or read elsewhere (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  writeFileSync(path.join(outside, 'secret.css'), 'SECRET')
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  writeFileSync(design(root, 'panel.css'), 'h1{color:green}')

  // A kept file that is a link out.
  rmSync(heldIn(root, id, 'css/tokens.css'))
  symlinkSync(path.join(outside, 'secret.css'), heldIn(root, id, 'css/tokens.css'))
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 1000), /not a plain file/)
  assert.equal(readFileSync(design(root, 'panel.css'), 'utf8'), 'h1{color:green}')
  // A folder in the kept files that is a link out.
  rmSync(heldIn(root, id, 'css/tokens.css'))
  writeFileSync(heldIn(root, id, 'css/tokens.css'), ':root{--c:red}')
  rmSync(heldIn(root, id, 'img'), { recursive: true })
  symlinkSync(outside, heldIn(root, id, 'img'))
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 2000), /not a plain file/)
  assert.deepEqual(readdirSync(outside), ['secret.css'])
  // The page never reads through them either.
  assert.ok(!/SECRET/.test((await snapshotPage(root, 'minimal', id, 'p0')).html ?? ''))
  // A kept file that has the name of a page, and one with a dot-folder in its path, are not files a design keeps.
  rmSync(heldIn(root, id, 'img'))
  mkdirSync(heldIn(root, id, 'img'))
  writeFileSync(heldIn(root, id, 'a.html'), 'x')
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 3000), /not a file a design keeps/)
  rmSync(heldIn(root, id, 'a.html'))
  mkdirSync(heldIn(root, id, '.git'))
  writeFileSync(heldIn(root, id, '.git/config'), 'x')
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 4000), /not a file a design keeps/)
  assert.equal(readFileSync(design(root, 'panel.css'), 'utf8'), 'h1{color:green}')
})

test('a link in the design where a kept file goes is not written through (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  // img/ is a link out now; the restore must not put logo.png into it.
  rmSync(design(root, 'img'), { recursive: true })
  symlinkSync(outside, design(root, 'img'))
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 1000), /not a folder in the design now/)
  assert.deepEqual(readdirSync(outside), [])
  // The file itself being a link out is replaced as a link, never written through.
  rmSync(design(root, 'img'))
  mkdirSync(design(root, 'img'))
  writeFileSync(path.join(outside, 'logo.png'), 'KEEP')
  symlinkSync(path.join(outside, 'logo.png'), design(root, 'img/logo.png'))
  await restoreSnapshot(root, 'minimal', id, T0 + 2000)
  assert.equal(readFileSync(path.join(outside, 'logo.png'), 'utf8'), 'KEEP')
  assert.ok(lstatSync(design(root, 'img/logo.png')).isFile())
})

test('a snapshot written before kept files existed still lists, shows and restores (T18)', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(design(root, 'a.html'), '<link rel="stylesheet" href="style.css"><h1 data-dc-id="t">Before</h1>')
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  rmSync(design(root, '.snapshots', id, 'files'), { recursive: true, force: true })
  const meta = JSON.parse(readFileSync(design(root, '.snapshots', id, 'meta.json'), 'utf8'))
  assert.equal(meta.skipped, undefined)
  writeFileSync(design(root, 'a.html'), '<h1 data-dc-id="t">After</h1>')
  writeFileSync(design(root, 'style.css'), 'h1{color:pink}')
  assert.equal((await listSnapshots(root, 'minimal'))[0]!.pages, 1)
  const view = await snapshotView(root, 'minimal', id)
  assert.equal(view.filesDiffer, undefined)
  assert.match(view.artboards[0]!.version, /^[0-9a-f]{16}$/)
  // Its page reads the stylesheet as it is now, as it did.
  assert.match((await snapshotPage(root, 'minimal', id, 'a')).html ?? '', /h1\{color:pink\}/)
  await restoreSnapshot(root, 'minimal', id, T0 + 1000)
  assert.equal(readFileSync(design(root, 'a.html'), 'utf8'), '<link rel="stylesheet" href="style.css"><h1 data-dc-id="t">Before</h1>')
  assert.equal(readFileSync(design(root, 'style.css'), 'utf8'), 'h1{color:pink}')
})

test('the answers through the worker carry the left-out files and the pages that differ through a file (T18)', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  writeFileSync(design(root, 'css/tokens.css'), ':root{--c:blue}')
  const { worker } = await boot(root)
  const design2 = await worker.request('dc.snapshot.design', { ws: 'w1', slug: 'minimal', snapshot: id })
  assert.deepEqual(design2.filesDiffer, ['p0', 'p1'])
  await worker.request('dc.snapshot.restore', { ws: 'w1', slug: 'minimal', snapshot: id })
  assert.equal(readFileSync(design(root, 'css/tokens.css'), 'utf8'), ':root{--c:red}')
  await worker.deactivate()
})

test('T18 review: three pages share panel.css and a round changes only it; See before marks all three with the old stylesheet, Restore puts it back and Undo brings the new one again', async () => {
  const root = makeRoot([])
  mkdirSync(design(root, 'panel-directions'), { recursive: true })
  writeFileSync(design(root, 'design.json'), specOf('a.html', 'b.html', 'c.html'))
  for (const name of ['a.html', 'b.html', 'c.html']) writeFileSync(design(root, name), page2('panel-directions/panel.css'))
  writeFileSync(design(root, 'panel-directions/panel.css'), 'h1{color:red}')
  const id = idOf(await snapshotBefore(root, 'minimal', 'comments', '', T0))
  writeFileSync(design(root, 'panel-directions/panel.css'), 'h1{color:blue}')
  const view = await snapshotView(root, 'minimal', id)
  assert.deepEqual(view.filesDiffer, ['p0', 'p1', 'p2'])
  for (const artboard of ['p0', 'p1', 'p2']) {
    const html = (await snapshotPage(root, 'minimal', id, artboard)).html!
    assert.match(html, /color:red/)
    assert.ok(!/color:blue/.test(html))
  }
  const { before } = await restoreSnapshot(root, 'minimal', id, T0 + 60_000)
  assert.equal(readFileSync(design(root, 'panel-directions/panel.css'), 'utf8'), 'h1{color:red}')
  await restoreSnapshot(root, 'minimal', before, T0 + 120_000)
  assert.equal(readFileSync(design(root, 'panel-directions/panel.css'), 'utf8'), 'h1{color:blue}')
})

test('T18 review: "Before restoring" keeps a file the restore replaces even when the pages no longer use it, so Undo brings it back', async () => {
  const root = makeRoot([])
  mkdirSync(design(root), { recursive: true })
  writeFileSync(design(root, 'design.json'), specOf('a.html'))
  writeFileSync(design(root, 'a.html'), page2('old.css'))
  writeFileSync(design(root, 'old.css'), 'h1{color:red}')
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  // The agent moved the page to new.css and reused old.css for something else.
  writeFileSync(design(root, 'a.html'), page2('new.css'))
  writeFileSync(design(root, 'new.css'), 'h1{color:green}')
  writeFileSync(design(root, 'old.css'), 'p{margin:0}')
  const { before } = await restoreSnapshot(root, 'minimal', id, T0 + 60_000)
  assert.equal(readFileSync(design(root, 'old.css'), 'utf8'), 'h1{color:red}')
  assert.equal(readFileSync(heldIn(root, before, 'old.css'), 'utf8'), 'p{margin:0}')
  await restoreSnapshot(root, 'minimal', before, T0 + 120_000)
  assert.equal(readFileSync(design(root, 'old.css'), 'utf8'), 'p{margin:0}')
  assert.equal(readFileSync(design(root, 'new.css'), 'utf8'), 'h1{color:green}')
})

test('T18 review: pruning the oldest snapshots by count keeps the bytes a newer snapshot links to', async () => {
  const root = makeRoot([])
  richDesign(root)
  writeFileSync(design(root, 'img/logo.png'), Buffer.alloc(1024, 5))
  const ids: string[] = []
  for (let n = 0; n < SNAPSHOT_KEEP + 3; n++) {
    writeFileSync(design(root, 'b.html'), page2('panel.css') + `<img src="img/logo.png"><p>${n}</p>`)
    ids.push(idOf(await takeSnapshot(root, 'minimal', 'fix', `Before ${n}`, T0 + n * 1000)))
  }
  assert.deepEqual(snapshotsOf(root), ids.slice(3))
  const newest = lstatSync(heldIn(root, ids.at(-1)!, 'img/logo.png'))
  assert.equal(newest.nlink, SNAPSHOT_KEEP, 'one disk file for the 20 left, none for the ones that went')
  assert.deepEqual([...readFileSync(heldIn(root, ids[3]!, 'img/logo.png'))], [...Buffer.alloc(1024, 5)])
})

test('T18 review: on a disk that ignores case, Comments.json or HOME.HTML is never kept as a page\'s file nor written by a restore', async () => {
  const root = makeRoot([])
  mkdirSync(design(root), { recursive: true })
  writeFileSync(design(root, 'design.json'), specOf('a.html'))
  writeFileSync(design(root, 'a.html'), '<img src="Comments.JSON"><img src="B.HTML"><link rel="stylesheet" href="s.css">')
  writeFileSync(design(root, 'Comments.JSON'), '{}')
  writeFileSync(design(root, 'B.HTML'), 'x')
  writeFileSync(design(root, 's.css'), 'a{}')
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  assert.deepEqual(readdirSync(heldIn(root, id)), ['s.css'])
  writeFileSync(heldIn(root, id, 'Design.JSON'), '{"version":1}')
  await assert.rejects(restoreSnapshot(root, 'minimal', id, T0 + 1000), /not a file a design keeps/)
})

test('T18 review: a kept file is compared with the live one only inside the design, never through a folder that links out', async () => {
  const root = makeRoot([])
  richDesign(root)
  const id = idOf(await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0))
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  mkdirSync(path.join(outside, 'deep'))
  writeFileSync(path.join(outside, 'tokens.css'), ':root{--c:red}')
  writeFileSync(path.join(outside, 'deep/app.js'), 'console.log(1)')
  rmSync(design(root, 'css'), { recursive: true })
  symlinkSync(outside, design(root, 'css'))
  // The same bytes sit outside, but the live page cannot reach them, so the pages count as different.
  assert.deepEqual((await snapshotView(root, 'minimal', id)).filesDiffer, ['p0', 'p1'])
})

test('T18 review: the listing names each snapshot\'s artboards, so Restore can say which ones added since leave the canvas', async () => {
  const root = makeRoot([])
  richDesign(root)
  await takeSnapshot(root, 'minimal', 'comments', 'Before 1 comment', T0)
  assert.deepEqual((await listSnapshots(root, 'minimal'))[0]!.artboards, ['p0', 'p1'])
})
