// Snapshots (T13): the pages kept before each request, and put back on request.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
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
  assert.deepEqual(readdirSync(design(root, '.snapshots', id)).sort(), ['a.html', 'design.json', 'meta.json', 'tweaks.css', 'tweaks.json'])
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
