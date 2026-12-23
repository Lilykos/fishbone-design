import { assert, test } from 'orca/testing'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeBareRoot, makeRoot } from '../tests/helpers.ts'
import { addComment, ConflictError, deleteComment, reopenComment, resolveComments, markSent, editText, initCanvas, moveElement, readComments, resizeArtboard, rememberDesignAgent, trashDesign, viewArtboard } from './store.ts'
import { CLI_ASSET } from './cli-asset.ts'
import { splitDeclarations } from './html-patch.ts'

const anchor = { artboardId: 'a', dcId: 'p', path: 'body > p', tag: 'p', text: 'Hello', html: '<p>', rect: { x: 0, y: 0, width: 1, height: 1 } }
const page = (root: string) => path.join(root, 'fishbone-design/minimal/a.html')

test('moveElement refuses a stale version', async () => {
  const root = makeRoot(['minimal'])
  const before = readFileSync(page(root), 'utf8')
  await assert.rejects(moveElement(root, 'minimal', 'a', 'p', { translate: '10px 0px' }, 'old'), (e: unknown) => e instanceof ConflictError)
  assert.equal(readFileSync(page(root), 'utf8'), before)
})

test('moveElement writes translate on the named element', async () => {
  const root = makeRoot(['minimal'])
  const { source } = await viewArtboard(root, 'minimal', 'a')
  await moveElement(root, 'minimal', 'a', 'p', { translate: '10px 0px' }, source)
  assert.match(readFileSync(page(root), 'utf8'), /data-dc-id="p" style="translate: 10px 0px;?"/)
})

test('moveElement writes width and height on the named element', async () => {
  const root = makeRoot(['minimal'])
  const { source } = await viewArtboard(root, 'minimal', 'a')
  await moveElement(root, 'minimal', 'a', 'p', { width: '200px', height: '120px' }, source)
  assert.match(readFileSync(page(root), 'utf8'), /data-dc-id="p" style="width: 200px; height: 120px;?"/)
})

test('editText keeps entities around the change', async () => {
  const root = makeRoot(['minimal'])
  const { source } = await viewArtboard(root, 'minimal', 'a')
  await editText(root, 'minimal', 'a', { dcId: 'title', path: [], index: 0 }, 'Tom & Jerry', 'Tim & Jerry', source)
  assert.match(readFileSync(page(root), 'utf8'), /Tim &amp; Jerry/)
})

test('pin numbers only go up: a deleted comment’s number is never handed out again (review C7, N4)', async () => {
  const root = makeRoot(['minimal'])
  const first = await addComment(root, 'minimal', 'one', anchor, 1)
  const second = await addComment(root, 'minimal', 'two', anchor, 2)
  const third = await addComment(root, 'minimal', 'three', anchor, 3)
  assert.deepEqual([first.number, second.number, third.number], [1, 2, 3])
  await deleteComment(root, 'minimal', third.id)
  assert.equal((await addComment(root, 'minimal', 'four', anchor, 4)).number, 4)
  // With no comments left, the next pin still takes the next number.
  for (const comment of (await readComments(root, 'minimal')).comments) await deleteComment(root, 'minimal', comment.id)
  assert.equal((await addComment(root, 'minimal', 'five', anchor, 5)).number, 5)
})

test('trash moves the design under .trash', async () => {
  const root = makeRoot(['minimal'])
  const { trashedTo } = await trashDesign(root, 'minimal', Date.UTC(2026, 10, 25))
  assert.ok(trashedTo.startsWith('fishbone-design/.trash/minimal-'))
  assert.equal(existsSync(path.join(root, 'fishbone-design/minimal')), false)
})

test('initCanvas writes the Orca entry, is idempotent, and keeps a hand-written README', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/README.md'), '# My notes\n')
  assert.equal(await initCanvas(root), true)
  assert.equal(await initCanvas(root), false)
  assert.equal(JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8')).version, 1)
  assert.equal(readFileSync(path.join(root, 'fishbone-design/README.md'), 'utf8'), '# My notes\n')
  assert.equal(existsSync(path.join(root, 'fishbone-design/canvas.json')), false)
})

test('rememberDesignAgent writes canvas.design.json and leaves canvas.json alone', async () => {
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/canvas.json'), '{"version":1}')
  await rememberDesignAgent(root, 'minimal', 'session-1')
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8')).agents, { minimal: 'session-1' })
  assert.equal(readFileSync(path.join(root, 'fishbone-design/canvas.json'), 'utf8'), '{"version":1}')
  assert.ok(readdirSync(path.join(root, 'fishbone-design')).includes('canvas.design.json'))
})

test('initCanvas gives the entry a random id', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const entry = JSON.parse(readFileSync(path.join(root, 'fishbone-design/canvas.design.json'), 'utf8'))
  assert.equal(entry.version, 1)
  assert.match(entry.id, /^[a-f0-9]{16}$/)
})

test('initCanvas creates the canvas folder in a bare workspace root (#71)', async () => {
  const root = makeBareRoot()
  assert.equal(await initCanvas(root, CLI_ASSET as string), true)
  assert.ok(existsSync(path.join(root, 'fishbone-design/canvas.design.json')))
  assert.ok(existsSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')))
  assert.ok(existsSync(path.join(root, 'fishbone-design/.canvas/GUIDE.md')))
})

test('initCanvas installs the agent CLI and guide under fishbone-design/.canvas', async () => {
  const root = makeRoot([])
  const cli = CLI_ASSET as string
  await initCanvas(root, cli)
  assert.ok(readFileSync(path.join(root, 'fishbone-design/.canvas/dc.mjs')).equals(readFileSync(cli)))
  assert.match(readFileSync(path.join(root, 'fishbone-design/.canvas/GUIDE.md'), 'utf8'), /dc\.mjs resolve/)
})

test('initCanvas replaces an older CLI copy with the bundle, and a call without a bundle leaves it alone (T02)', async () => {
  const root = makeRoot(['minimal'])
  const cli = CLI_ASSET as string
  const installed = path.join(root, 'fishbone-design/.canvas/dc.mjs')
  mkdirSync(path.dirname(installed), { recursive: true })
  writeFileSync(installed, '// an older CLI\n')
  await initCanvas(root)
  assert.equal(readFileSync(installed, 'utf8'), '// an older CLI\n')
  await initCanvas(root, cli)
  assert.ok(readFileSync(installed).equals(readFileSync(cli)))
})

test('initCanvas leaves a Paseo README in place', async () => {
  const root = makeRoot([])
  const paseo = '# Designs\n\nThis folder holds designs shown on the Design canvas in Paseo. (old guide)\n'
  writeFileSync(path.join(root, 'fishbone-design/README.md'), paseo)
  await initCanvas(root)
  assert.equal(readFileSync(path.join(root, 'fishbone-design/README.md'), 'utf8'), paseo)
})

test('splitDeclarations keeps a character reference whole (#73)', () => {
  assert.deepEqual(splitDeclarations('font-family: &quot;Inter&quot;, sans-serif; color: red'), ['font-family: &quot;Inter&quot;, sans-serif', 'color: red'])
  assert.deepEqual(splitDeclarations('font-family: &#39;Inter&#39;; color: red'), ['font-family: &#39;Inter&#39;', 'color: red'])
})

for (const style of ['font-family: &quot;Inter&quot;, sans-serif; color: red', 'font-family: &#39;Inter&#39;; color: red']) {
  test(`a move and a resize keep the inline style "${style}" intact (#73)`, async () => {
    const root = makeRoot(['minimal'])
    const html = `<!doctype html><p data-dc-id="p" style="${style}">Hi</p>`
    writeFileSync(page(root), html)
    const moved = await viewArtboard(root, 'minimal', 'a')
    await moveElement(root, 'minimal', 'a', 'p', { translate: '10px 0px' }, moved.source)
    assert.equal(readFileSync(page(root), 'utf8'), html.replace(`style="${style}"`, `style="${style}; translate: 10px 0px"`))
    const resized = await viewArtboard(root, 'minimal', 'a')
    await moveElement(root, 'minimal', 'a', 'p', { width: '200px', height: '120px' }, resized.source)
    assert.equal(readFileSync(page(root), 'utf8'), html.replace(`style="${style}"`, `style="${style}; translate: 10px 0px; width: 200px; height: 120px"`))
  })
}

test('T07: reopening a resolved comment sends it back as not sent, keeps its number and anchor, and moves the history into the thread', async () => {
  const root = makeRoot(['minimal'])
  const added = await addComment(root, 'minimal', 'Bigger', anchor, 1)
  await markSent(root, 'minimal', [added.id], 2)
  await resolveComments(root, 'minimal', [{ comment: added.id, note: 'Made it 20px' }], 3)
  const reopened = await reopenComment(root, 'minimal', added.id, 'Still too small', 4)
  assert.equal(reopened.status, 'pending')
  assert.equal(reopened.number, added.number)
  assert.deepEqual(reopened.anchor, anchor)
  assert.deepEqual(reopened.thread, [{ by: 'agent', text: 'Made it 20px', at: 3 }, { by: 'you', text: 'Still too small', at: 4 }])
  for (const gone of ['resolution', 'resolvedAt', 'sentAt'] as const) assert.equal(gone in reopened, false, gone)
  assert.deepEqual((await readComments(root, 'minimal')).comments[0], reopened, 'and it is what the file holds')
})

test('T07: reopening without a reply adds only the agent’s note, and a second resolution keeps the earlier exchange', async () => {
  const root = makeRoot(['minimal'])
  const added = await addComment(root, 'minimal', 'Bigger', anchor, 1)
  await resolveComments(root, 'minimal', [{ comment: added.id, note: 'First try' }], 2)
  assert.deepEqual((await reopenComment(root, 'minimal', added.id, undefined, 3)).thread, [{ by: 'agent', text: 'First try', at: 2 }])
  await resolveComments(root, 'minimal', [{ comment: added.id, note: 'Second try' }], 4)
  const [again] = (await readComments(root, 'minimal')).comments
  assert.equal(again!.resolution, 'Second try', 'the new note is the resolution')
  assert.deepEqual(again!.thread, [{ by: 'agent', text: 'First try', at: 2 }], 'the earlier exchange stays')
  const third = await reopenComment(root, 'minimal', added.id, 'Closer', 5)
  assert.deepEqual(third.thread!.map((entry) => `${entry.by}: ${entry.text}`), ['agent: First try', 'agent: Second try', 'you: Closer'], 'oldest first')
})

test('T07: a thread keeps the newest 20 entries', async () => {
  const root = makeRoot(['minimal'])
  const added = await addComment(root, 'minimal', 'Bigger', anchor, 1)
  let last = added
  for (let round = 1; round <= 14; round++) {
    await resolveComments(root, 'minimal', [{ comment: added.id, note: `note ${round}` }], round * 10)
    last = await reopenComment(root, 'minimal', added.id, `reply ${round}`, round * 10 + 1)
  }
  assert.equal(last.thread!.length, 20)
  assert.deepEqual([last.thread![0]!.text, last.thread![19]!.text], ['note 5', 'reply 14'], 'the oldest were dropped')
})

test('T07: a comment that is not resolved cannot be reopened, and one that is gone says so', async () => {
  const root = makeRoot(['minimal'])
  const added = await addComment(root, 'minimal', 'Bigger', anchor, 1)
  await assert.rejects(reopenComment(root, 'minimal', added.id, 'x', 2), /resolved/)
  await markSent(root, 'minimal', [added.id], 2)
  await assert.rejects(reopenComment(root, 'minimal', added.id, undefined, 3), /resolved/)
  await assert.rejects(reopenComment(root, 'minimal', 'c-nope0000', undefined, 3), /no longer exists/)
  assert.equal((await readComments(root, 'minimal')).comments[0]!.thread, undefined)
})

test('T07: a comments.json from 1.0.0 (no thread) is read, and a resolved comment with no note reopens with an empty thread', async () => {
  const root = makeRoot(['minimal'])
  const added = await addComment(root, 'minimal', 'Bigger', anchor, 1)
  await resolveComments(root, 'minimal', [{ comment: added.id, note: '' }], 2)
  const reopened = await reopenComment(root, 'minimal', added.id, undefined, 3)
  assert.equal(reopened.status, 'pending')
  assert.equal('thread' in reopened, false)
})

const manifestPath = (root: string) => path.join(root, 'fishbone-design/minimal/design.json')

test('resizeArtboard writes only the artboard\'s width and leaves the rest of design.json as it was', async () => {
  const root = makeRoot(['minimal'])
  // Written as the plugin writes it, so everything but the width can be compared as text.
  const first = JSON.parse(readFileSync(manifestPath(root), 'utf8'))
  writeFileSync(manifestPath(root), `${JSON.stringify(first, null, 2)}\n`)
  const before = readFileSync(manifestPath(root), 'utf8')
  const was = first.artboards[0].width
  await resizeArtboard(root, 'minimal', first.artboards[0].id, 834)
  const after = readFileSync(manifestPath(root), 'utf8')
  assert.equal(after, before.replace(`"width": ${was}`, '"width": 834'))
  assert.notEqual(after, before)
})

test('resizeArtboard refuses an unknown artboard and a width outside 160 to 4096, and writes nothing', async () => {
  const root = makeRoot(['minimal'])
  const before = readFileSync(manifestPath(root), 'utf8')
  const id = JSON.parse(before).artboards[0].id
  await assert.rejects(resizeArtboard(root, 'minimal', 'nope', 400), /No artboard nope/)
  for (const width of [159, 4097, 0, -5, 400.5, Number.NaN]) await assert.rejects(resizeArtboard(root, 'minimal', id, width), /160 to 4096/)
  assert.equal(readFileSync(manifestPath(root), 'utf8'), before)
  await resizeArtboard(root, 'minimal', id, 160)
  await resizeArtboard(root, 'minimal', id, 4096)
  assert.equal(JSON.parse(readFileSync(manifestPath(root), 'utf8')).artboards[0].width, 4096)
})

test('resizeArtboard keeps a pinned position, a fixed height and the group', async () => {
  const root = makeRoot(['minimal'])
  const manifest = JSON.parse(readFileSync(manifestPath(root), 'utf8'))
  manifest.artboards[0] = { ...manifest.artboards[0], height: 700, x: 40, y: 50, group: 'Flow' }
  writeFileSync(manifestPath(root), JSON.stringify(manifest))
  await resizeArtboard(root, 'minimal', manifest.artboards[0].id, 500)
  assert.deepEqual(JSON.parse(readFileSync(manifestPath(root), 'utf8')).artboards[0], { ...manifest.artboards[0], width: 500 })
})
