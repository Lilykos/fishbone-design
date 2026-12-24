// Variants: keeping one artboard of a group moves the others to the design's .trash and Undo puts them back (T11).
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { addComment, keepArtboard, readComments, readManifest, undoKeep, writeManifest } from './store.ts'
import { listFacts } from './facts.ts'
import { resetWorkspaceCache } from './workspace.ts'
import '../shared/protocol.ts'

const SLUG = 'sample-alternatives'
const anchorOn = (artboardId: string) => ({ artboardId, dcId: 'p', path: 'body > p', tag: 'p', text: 'Hello', html: '<p>', rect: { x: 0, y: 0, width: 1, height: 1 } })
const dir = (root: string) => path.join(root, 'fishbone-design', SLUG)
const text = (root: string, name: string) => readFileSync(path.join(dir(root), name), 'utf8')

/** A design with comments on two of the Mac variants and one on an iPhone one, its files written the way the worker writes them. */
async function setup() {
  const root = makeRoot([SLUG])
  const manifest = (await readManifest(root, SLUG)).manifest!
  await writeManifest(root, SLUG, manifest)
  await addComment(root, SLUG, 'Bigger title', anchorOn('studio-mac'), 1)
  await addComment(root, SLUG, 'Warmer', anchorOn('notebook-mac'), 2)
  await addComment(root, SLUG, 'Keep the sidebar', anchorOn('ledger-mac'), 3)
  await addComment(root, SLUG, 'On the phone', anchorOn('ledger-ios'), 4)
  return root
}

const WHEN = Date.UTC(2026, 11, 24, 10, 30, 5)

test('keeping one moves the group\'s others into the design\'s .trash, with their comments', async () => {
  const root = await setup()
  const studio = text(root, 'studio-mac.html')
  const result = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  assert.equal(result.removedArtboards, 2)
  assert.equal(result.removedComments, 2)
  assert.equal(result.undoId, '20261224-103005')
  const trash = path.join(dir(root), '.trash', result.undoId)
  assert.deepEqual(readdirSync(trash).sort(), ['keep.json', 'notebook-mac.html', 'studio-mac.html'])
  assert.equal(readFileSync(path.join(trash, 'studio-mac.html'), 'utf8'), studio)
  assert.equal(existsSync(path.join(dir(root), 'studio-mac.html')), false)
  assert.equal(existsSync(path.join(dir(root), 'notebook-mac.html')), false)
  assert.equal(existsSync(path.join(dir(root), 'ledger-mac.html')), true)
})

test('keep updates the manifest and the comments together, and leaves other groups alone', async () => {
  const root = await setup()
  const before = (await readManifest(root, SLUG)).manifest!
  await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  const after = (await readManifest(root, SLUG)).manifest!
  assert.deepEqual(after.artboards.map((a) => a.id), ['ledger-mac', 'ledger-ios', 'studio-ios', 'notebook-ios'])
  // The last one of its group loses the group; the other group's artboards are exactly as they were.
  assert.equal(after.artboards[0]!.group, undefined)
  assert.deepEqual(after.artboards.slice(1), before.artboards.slice(3))
  assert.deepEqual((await readComments(root, SLUG)).comments.map((c) => c.body), ['Keep the sidebar', 'On the phone'])
  assert.equal(existsSync(path.join(dir(root), 'ledger-ios.html')), true)
  // Pin numbers still only go up.
  assert.equal((await readComments(root, SLUG)).nextNumber, 5)
})

test('a keep leaves no stale listing behind, and neither does its undo', async () => {
  const root = await setup()
  const count = async () => (await listFacts(root, [SLUG]))[0]!.summary.artboards
  assert.equal(await count(), 6)
  const { undoId } = await keepArtboard(root, SLUG, 'studio-mac', WHEN)
  assert.equal(await count(), 4)
  assert.equal((await listFacts(root, [SLUG]))[0]!.summary.openComments, 2)
  await undoKeep(root, SLUG, undoId)
  assert.equal(await count(), 6)
  assert.equal((await listFacts(root, [SLUG]))[0]!.summary.openComments, 4)
})

test('undo restores the pages, design.json and comments.json byte for byte', async () => {
  const root = await setup()
  const names = ['design.json', 'comments.json', 'ledger-mac.html', 'studio-mac.html', 'notebook-mac.html', 'ledger-ios.html']
  const before = Object.fromEntries(names.map((name) => [name, readFileSync(path.join(dir(root), name))]))
  const { undoId } = await keepArtboard(root, SLUG, 'studio-mac', WHEN)
  assert.notDeepEqual(text(root, 'design.json'), before['design.json']!.toString())
  assert.deepEqual(await undoKeep(root, SLUG, undoId), { restoredArtboards: 2 })
  for (const name of names) assert.ok(readFileSync(path.join(dir(root), name)).equals(before[name]!), `${name} is as it was`)
  // The record is gone with the pages, so the same undo cannot run twice.
  assert.equal(existsSync(path.join(dir(root), '.trash', undoId)), false)
  await assert.rejects(undoKeep(root, SLUG, undoId), /nothing left to undo/)
})

test('a comment keeps every field it carries through a keep and its undo', async () => {
  const root = await setup()
  const file = path.join(dir(root), 'comments.json')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.comments[0].anchor.region = { x: 1, y: 2, width: 30, height: 40 }
  raw.comments[0].thread = [{ by: 'agent', text: 'Done', at: 5 }]
  const picture = `${raw.comments[0].id}-1.png`
  raw.comments[0].images = [picture]
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`)
  mkdirSync(path.join(dir(root), '.comments'), { recursive: true })
  const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  writeFileSync(path.join(dir(root), '.comments', picture), bytes)
  // Another comment's picture, which the removed comment does not own, stays where it is.
  const other = `${raw.comments[2].id}-1.png`
  writeFileSync(path.join(dir(root), '.comments', other), bytes)
  const before = readFileSync(file, 'utf8')
  const { undoId } = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  // The removed comment's picture went to the trash with it.
  assert.equal(existsSync(path.join(dir(root), '.comments', picture)), false)
  assert.ok(readFileSync(path.join(dir(root), '.trash', undoId, '.comments', picture)).equals(bytes))
  assert.ok(readFileSync(path.join(dir(root), '.comments', other)).equals(bytes))
  await undoKeep(root, SLUG, undoId)
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.ok(readFileSync(path.join(dir(root), '.comments', picture)).equals(bytes))
  assert.equal(existsSync(path.join(dir(root), '.trash', undoId)), false)
})

test('undo refuses to pass the 48 artboards a design can have, and to overwrite a picture made since', async () => {
  const root = await setup()
  const { undoId } = await keepArtboard(root, SLUG, 'studio-mac', WHEN)
  const manifest = (await readManifest(root, SLUG)).manifest!
  const extra = Array.from({ length: 44 - manifest.artboards.length + 3 }, (_, n) => ({ id: `extra-${n}`, title: `Extra ${n}`, file: `extra-${n}.html`, width: 400 }))
  await writeManifest(root, SLUG, { ...manifest, artboards: [...manifest.artboards, ...extra] })
  await assert.rejects(undoKeep(root, SLUG, undoId), /pass the 48/)
  // Nothing moved: the pages are still in the trash, and the record with them.
  assert.ok(existsSync(path.join(dir(root), '.trash', undoId, 'keep.json')))
  assert.ok(existsSync(path.join(dir(root), '.trash', undoId, 'notebook-mac.html')))
  assert.equal(existsSync(path.join(dir(root), 'notebook-mac.html')), false)
})

test('undo puts the artboards back where they stood, even after another change to the design', async () => {
  const root = await setup()
  const { undoId } = await keepArtboard(root, SLUG, 'studio-mac', WHEN)
  // The kept artboard is widened meanwhile, and a comment is added: neither is lost by the undo.
  const manifest = (await readManifest(root, SLUG)).manifest!
  await writeManifest(root, SLUG, { ...manifest, artboards: manifest.artboards.map((a) => (a.id === 'studio-mac' ? { ...a, width: 1200 } : a)) })
  await addComment(root, SLUG, 'Later', anchorOn('studio-mac'), 9)
  await undoKeep(root, SLUG, undoId)
  const after = (await readManifest(root, SLUG)).manifest!
  assert.deepEqual(after.artboards.map((a) => a.id), ['ledger-mac', 'studio-mac', 'notebook-mac', 'ledger-ios', 'studio-ios', 'notebook-ios'])
  const studio = after.artboards[1]!
  assert.equal(studio.width, 1200)
  assert.equal(studio.group, 'Mac alternatives')
  assert.equal((await readComments(root, SLUG)).comments.length, 5)
})

test('an artboard with no group, or alone in its group, cannot be kept', async () => {
  const root = await setup()
  const manifest = (await readManifest(root, SLUG)).manifest!
  await writeManifest(root, SLUG, { ...manifest, artboards: manifest.artboards.map((a) => (a.id === 'ledger-ios' ? { ...a, group: 'Alone' } : a.id === 'studio-ios' ? { ...a, group: undefined } : a)) })
  await assert.rejects(keepArtboard(root, SLUG, 'ledger-ios', WHEN), /alone in its group/)
  await assert.rejects(keepArtboard(root, SLUG, 'studio-ios', WHEN), /not in a group/)
  await assert.rejects(keepArtboard(root, SLUG, 'nope', WHEN), /No artboard/)
  assert.equal(existsSync(path.join(dir(root), '.trash')), false)
})

test('two keeps in the same second get their own folders', async () => {
  const root = await setup()
  const first = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  const second = await keepArtboard(root, SLUG, 'ledger-ios', WHEN)
  assert.notEqual(first.undoId, second.undoId)
  assert.match(second.undoId, /^20261224-103005-2$/)
})

test('a name in the request cannot reach outside the design', async () => {
  const root = await setup()
  for (const undoId of ['../../../etc', '..', '20261224-103005/../..', '/etc', '', 'x'.repeat(40)]) {
    await assert.rejects(undoKeep(root, SLUG, undoId), /not a keep to undo/)
  }
  // A record someone edited to name a page outside its folder is refused whole, and nothing moves.
  const { undoId } = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  const record = path.join(dir(root), '.trash', undoId, 'keep.json')
  const edited = JSON.parse(readFileSync(record, 'utf8'))
  edited.removed[0].artboard.file = '../../../outside.html'
  writeFileSync(record, JSON.stringify(edited))
  await assert.rejects(undoKeep(root, SLUG, undoId), /can not be read/)
  assert.equal(existsSync(path.join(root, 'outside.html')), false)
  assert.equal(existsSync(path.join(dir(root), '.trash', undoId, 'studio-mac.html')), true)
})

test('a .trash that is a link out of the design is not written through', async () => {
  const root = await setup()
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  symlinkSync(outside, path.join(dir(root), '.trash'))
  await assert.rejects(keepArtboard(root, SLUG, 'ledger-mac', WHEN), /links outside/)
  assert.deepEqual(readdirSync(outside), [])
  assert.equal(existsSync(path.join(dir(root), 'studio-mac.html')), true)
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 6)
  assert.equal((await readComments(root, SLUG)).comments.length, 4)
})

test('a page missing from disk does not stop a keep, and comes back as missing', async () => {
  const root = await setup()
  const { rmSync } = await import('node:fs')
  rmSync(path.join(dir(root), 'notebook-mac.html'))
  const { undoId } = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 4)
  await undoKeep(root, SLUG, undoId)
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 6)
  assert.equal(existsSync(path.join(dir(root), 'notebook-mac.html')), false)
})

// ---- Through the worker: refused while an agent is in the middle of a turn on the design ----

async function boot(root: string, state: 'working' | 'done') {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces({ w1: root }),
      'agents.list': { agents: [{ terminalId: 'a1', title: 'Claude', agent: 'claude', state, stateStartedAt: Date.now() - 1000, sessionId: 's1', task: null }] },
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'x', terminals: [{ id: 'a1' }] },
      'terminal.sendText': { accepted: true },
      'notifications.show': { shown: true },
      'statusBar.update': {},
    },
  })
  return mountWorker(main, { host })
}

test('Keep and Undo are refused with a plain message while an agent is working on the design', async () => {
  const root = await setup()
  const worker = await boot(root, 'working')
  await worker.request('dc.send', { ws: 'w1', slug: SLUG, kind: 'comments', text: 'Revise', terminalId: 'a1' })
  await assert.rejects(worker.request('dc.keepArtboard', { ws: 'w1', slug: SLUG, artboardId: 'ledger-mac' }), /agent is working on this design/)
  await assert.rejects(worker.request('dc.undoKeep', { ws: 'w1', slug: SLUG, undoId: '20261224-103005' }), /agent is working on this design/)
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 6)
  assert.equal(existsSync(path.join(dir(root), '.trash')), false)
  await worker.deactivate()
})

test('Keep and Undo work while the agent has finished, and the request validates its names', async () => {
  const root = await setup()
  const worker = await boot(root, 'done')
  await assert.rejects(worker.request('dc.keepArtboard', { ws: 'w1', slug: SLUG, artboardId: '../ledger-mac' }), /artboardId/)
  await assert.rejects(worker.request('dc.keepArtboard', { ws: 'w1', slug: '../x', artboardId: 'ledger-mac' }), /slug/)
  const kept = await worker.request('dc.keepArtboard', { ws: 'w1', slug: SLUG, artboardId: 'ledger-mac' })
  assert.equal(kept.removedArtboards, 2)
  assert.equal(kept.removedComments, 2)
  assert.deepEqual(await worker.request('dc.undoKeep', { ws: 'w1', slug: SLUG, undoId: kept.undoId }), { restoredArtboards: 2 })
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 6)
  await worker.deactivate()
})

test('a variants request is written to .requests/<time>-variants.md and the agent is pointed at it', async () => {
  const root = await setup()
  const worker = await boot(root, 'done')
  const before = readFileSync(path.join(dir(root), 'comments.json'), 'utf8')
  const sent = await worker.request('dc.send', { ws: 'w1', slug: SLUG, kind: 'variants', text: 'Please add 2 variants of the artboard "Ledger"', terminalId: 'a1' })
  assert.match(sent.request, new RegExp(`^fishbone-design/${SLUG}/\\.requests/\\d{8}-\\d{6}-variants\\.md$`))
  assert.match(readFileSync(path.join(root, sent.request), 'utf8'), /add 2 variants/)
  // Nothing about the comments changes: a variants request carries none.
  assert.equal(readFileSync(path.join(dir(root), 'comments.json'), 'utf8'), before)
  // The pages are kept before it, as before any request that changes the design.
  const kept = readdirSync(path.join(dir(root), '.snapshots')).filter((name) => !name.startsWith('.'))
  assert.equal(kept.length, 1)
  assert.equal(JSON.parse(readFileSync(path.join(dir(root), '.snapshots', kept[0]!, 'meta.json'), 'utf8')).label, 'Before variants')
  await worker.deactivate()
})

test('review: a page or picture in the trash that links out of the canvas folder is not moved back by Undo', async () => {
  const root = await setup()
  const { undoId } = await keepArtboard(root, SLUG, 'ledger-mac', WHEN)
  const outside = mkdtempSync(path.join(tmpdir(), 'dc-outside-'))
  writeFileSync(path.join(outside, 'secret.html'), 'secret')
  const trash = path.join(dir(root), '.trash', undoId)
  const { rmSync } = await import('node:fs')
  rmSync(path.join(trash, 'studio-mac.html'))
  symlinkSync(path.join(outside, 'secret.html'), path.join(trash, 'studio-mac.html'))
  await assert.rejects(undoKeep(root, SLUG, undoId), /links outside|outside/)
  assert.equal(existsSync(path.join(dir(root), 'studio-mac.html')), false)
  assert.equal(readFileSync(path.join(outside, 'secret.html'), 'utf8'), 'secret')
  assert.equal((await readManifest(root, SLUG)).manifest!.artboards.length, 4)
})
