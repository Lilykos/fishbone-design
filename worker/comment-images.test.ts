// Pictures on comments (T06): stored under <slug>/.comments/ with names the worker chooses, checked on their bytes.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import { CHUNK } from '../shared/protocol.ts'
import { COMMENT_IMAGE_MAX_BYTES, commentsFileSchema } from '../shared/design.ts'
import { commentsPrompt, formatComment } from '../shared/prompts.ts'
import * as main from './index.ts'
import { migrateCanvas } from './paths.ts'
import { addComment, deleteComment, editComment, exportDesign, importDesign, initCanvas, listSlugs, readComments, readManifest, readCommentImage } from './store.ts'
import { summarizePaths } from './watch.ts'
import { readZip, writeZip } from './zip.ts'
import { resetWorkspaceCache } from './workspace.ts'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)])
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const ANCHOR = { artboardId: 'a', path: 'body', tag: 'body', text: '', html: '', rect: { x: 0, y: 0, width: 10, height: 10 } }
const png = { bytes: PNG, type: 'png' as const }
const jpg = { bytes: JPEG, type: 'jpg' as const }

const folder = (root: string) => path.join(root, 'fishbone-design/minimal/.comments')

async function boot(root: string) {
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces({ w1: root }) } })
  return { host, worker: await mountWorker(main, { host }) }
}

async function upload(worker: any, bytes: Buffer, partSize = CHUNK) {
  const base64 = bytes.toString('base64')
  const { id } = await worker.request('dc.image.begin', { ws: 'w1' })
  for (let at = 0; at < base64.length; at += partSize) await worker.request('dc.image.part', { ws: 'w1', id, part: base64.slice(at, at + partSize) })
  return id as string
}

test('a comment keeps its images under .comments/ with names the worker chose, and lists them', async () => {
  const root = makeRoot(['minimal'])
  const comment = await addComment(root, 'minimal', 'Make it like this', ANCHOR, 1, [png, jpg])
  assert.deepEqual(comment.images, [`${comment.id}-1.png`, `${comment.id}-2.jpg`])
  assert.ok(readFileSync(path.join(folder(root), `${comment.id}-1.png`)).equals(PNG))
  assert.ok(readFileSync(path.join(folder(root), `${comment.id}-2.jpg`)).equals(JPEG))
  assert.deepEqual((await readComments(root, 'minimal')).comments[0]!.images, comment.images)
})

test('a comments.json written by 1.0.0 (no images) still parses and keeps working', async () => {
  const old = { version: 1, nextNumber: 2, comments: [{ id: 'c-abcd1234', number: 1, body: 'x', anchor: ANCHOR, status: 'pending', createdAt: 1 }] }
  assert.ok(commentsFileSchema.safeParse(old).success)
  const root = makeRoot(['minimal'])
  writeFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), JSON.stringify(old))
  const edited = await editComment(root, 'minimal', 'c-abcd1234', { addImages: [png] }, 2)
  assert.deepEqual(edited.images, ['c-abcd1234-1.png'])
})

test('at most three images: a fourth is refused and nothing is written', async () => {
  const root = makeRoot(['minimal'])
  await assert.rejects(addComment(root, 'minimal', 'x', ANCHOR, 1, [png, png, png, png]), /3 images at most/)
  assert.ok(!existsSync(folder(root)) || readdirSync(folder(root)).length === 0)
  const comment = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png, png])
  await assert.rejects(editComment(root, 'minimal', comment.id, { addImages: [png, png] }, 2), /3 images at most/)
  assert.equal(readdirSync(folder(root)).length, 2)
  // Removing one makes room, in the same change.
  const swapped = await editComment(root, 'minimal', comment.id, { addImages: [jpg, jpg], removeImages: [comment.images![0]!] }, 3)
  assert.equal(swapped.images!.length, 3)
  assert.ok(!existsSync(path.join(folder(root), comment.images![0]!)))
})

test('bytes that are not an image of an allowed type, or are too big, are refused', async () => {
  const root = makeRoot(['minimal'])
  await assert.rejects(addComment(root, 'minimal', 'x', ANCHOR, 1, [{ bytes: SVG, type: 'png' }]), /Only PNG, JPEG, WebP and GIF/)
  await assert.rejects(addComment(root, 'minimal', 'x', ANCHOR, 1, [{ bytes: Buffer.concat([PNG, Buffer.alloc(COMMENT_IMAGE_MAX_BYTES)]), type: 'png' }]), /over 5 MB/)
  assert.deepEqual((await readComments(root, 'minimal')).comments, [])
})

test('removing an image deletes its file; deleting the comment deletes the rest', async () => {
  const root = makeRoot(['minimal'])
  const comment = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png, jpg])
  const [first, second] = comment.images!
  const after = await editComment(root, 'minimal', comment.id, { removeImages: [first!] }, 2)
  assert.deepEqual(after.images, [second])
  assert.deepEqual(readdirSync(folder(root)), [second])
  await assert.rejects(editComment(root, 'minimal', comment.id, { removeImages: ['c-zzzz-9.png'] }, 3), /not on this comment/)
  const last = await editComment(root, 'minimal', comment.id, { removeImages: [second!] }, 4)
  assert.equal(last.images, undefined)
  const other = await addComment(root, 'minimal', 'y', ANCHOR, 5, [png])
  await deleteComment(root, 'minimal', other.id)
  assert.deepEqual(readdirSync(folder(root)), [])
})

test('deleting a comment whose comments.json was edited to list another comment\'s picture leaves that picture alone', async () => {
  const root = makeRoot(['minimal'])
  const owner = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png])
  const borrower = await addComment(root, 'minimal', 'y', ANCHOR, 2)
  const file = path.join(root, 'fishbone-design/minimal/comments.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  data.comments = data.comments.map((c: { id: string }) => (c.id === borrower.id ? { ...c, images: owner.images } : c))
  writeFileSync(file, JSON.stringify(data))
  await deleteComment(root, 'minimal', borrower.id)
  assert.deepEqual(readdirSync(folder(root)), owner.images, 'the owner keeps its picture')
})

test('a new image never takes the name of one still there', async () => {
  const root = makeRoot(['minimal'])
  const comment = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png, png])
  await editComment(root, 'minimal', comment.id, { removeImages: [`${comment.id}-1.png`] }, 2)
  const next = await editComment(root, 'minimal', comment.id, { addImages: [jpg] }, 3)
  assert.deepEqual(next.images, [`${comment.id}-2.png`, `${comment.id}-1.jpg`])
})

test('a resolved comment keeps its images unchanged', async () => {
  const root = makeRoot(['minimal'])
  const comment = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png])
  await editComment(root, 'minimal', comment.id, { status: 'resolved' }, 2)
  await assert.rejects(editComment(root, 'minimal', comment.id, { addImages: [png] }, 3), /Reopen it first/)
})

test('an image is read back only by a name of the worker\'s form, from inside the design', async () => {
  const root = makeRoot(['minimal'])
  const comment = await addComment(root, 'minimal', 'x', ANCHOR, 1, [png])
  const read = await readCommentImage(root, 'minimal', comment.images![0]!)
  assert.equal(read.type, 'image/png')
  assert.ok(read.bytes.equals(PNG))
  for (const name of ['../design.json', '../../x.png', '/etc/passwd', 'c-abcd-1.svg', 'x.png', `${comment.id}-1.png/../../design.json`]) {
    await assert.rejects(readCommentImage(root, 'minimal', name), /not a comment image/)
  }
  // A file swapped for something that is not an image is not served.
  writeFileSync(path.join(folder(root), comment.images![0]!), SVG)
  await assert.rejects(readCommentImage(root, 'minimal', comment.images![0]!), /not an image/)
})

test('.comments/ cannot be a way out of the workspace', async () => {
  const root = makeRoot(['minimal'])
  const outside = mkdtempSync(path.join(os.tmpdir(), 'outside-'))
  symlinkSync(outside, folder(root))
  await assert.rejects(addComment(root, 'minimal', 'x', ANCHOR, 1, [png]), /outside|links/)
  assert.deepEqual(readdirSync(outside), [])
  assert.deepEqual((await readComments(root, 'minimal')).comments, [], 'the comment is not saved without its image')
})

test('export carries the images and import brings them back to the same comments', async () => {
  const from = makeRoot(['minimal'])
  const to = makeRoot([])
  const comment = await addComment(from, 'minimal', 'x', ANCHOR, 1, [png, jpg])
  const { zip } = await exportDesign(from, 'minimal')
  const names = readZip(zip).map((entry) => entry.name)
  for (const image of comment.images!) assert.ok(names.includes(`minimal/.comments/${image}`), image)
  const result = await importDesign(to, zip)
  assert.equal(result.droppedImages, undefined)
  const back = (await readComments(to, result.slug)).comments[0]!
  assert.deepEqual(back.images, comment.images)
  assert.ok(readFileSync(path.join(to, 'fishbone-design', result.slug, '.comments', comment.images![0]!)).equals(PNG))
})

function zipWith(root: string, comment: object | object[], files: Record<string, Buffer>) {
  const base = path.join(root, 'fishbone-design/minimal')
  const entries = [
    { name: 'minimal/design.json', data: readFileSync(path.join(base, 'design.json')), mtime: 0 },
    { name: 'minimal/a.html', data: readFileSync(path.join(base, 'a.html')), mtime: 0 },
    { name: 'minimal/comments.json', data: Buffer.from(JSON.stringify({ version: 1, nextNumber: 2, comments: Array.isArray(comment) ? comment : [comment] })), mtime: 0 },
    ...Object.entries(files).map(([name, data]) => ({ name: `minimal/.comments/${name}`, data, mtime: 0 })),
  ]
  return writeZip(entries)
}

test('an import whose image is not an image drops it with a count, and the comment stays', async () => {
  const from = makeRoot(['minimal'])
  const to = makeRoot([])
  const comment = { id: 'c-abcd1234', number: 1, body: 'x', anchor: ANCHOR, status: 'pending', createdAt: 1, images: ['c-abcd1234-1.png', 'c-abcd1234-2.png', 'c-abcd1234-3.jpg'] }
  // Lists a picture that is another comment's own, and one the zip does not hold.
  const other = { id: 'c-other999', number: 2, body: 'y', anchor: ANCHOR, status: 'pending', createdAt: 1, images: ['c-abcd1234-4.png', 'c-other999-9.gif'] }
  const zip = zipWith(from, [comment, other], {
    'c-abcd1234-1.png': PNG,
    'c-abcd1234-2.png': SVG, // an SVG called .png
    'c-abcd1234-3.jpg': PNG, // a PNG called .jpg
    'c-abcd1234-4.png': PNG, // listed by the other comment, but it is not that comment's own
    'c-abcd1234-5.png': PNG, // not listed by anyone: left out
  })
  const result = await importDesign(to, zip)
  assert.equal(result.droppedImages, 4)
  const back = (await readComments(to, result.slug)).comments[0]!
  assert.deepEqual(back.images, ['c-abcd1234-1.png'])
  assert.equal(back.body, 'x')
  assert.deepEqual(readdirSync(path.join(to, 'fishbone-design', result.slug, '.comments')), ['c-abcd1234-1.png'])
})

test('an image in a zip over the size limit is dropped as well', async () => {
  const from = makeRoot(['minimal'])
  const to = makeRoot([])
  const big = Buffer.concat([PNG, Buffer.alloc(COMMENT_IMAGE_MAX_BYTES, 4)])
  const result = await importDesign(to, zipWith(from, { id: 'c-abcd1234', number: 1, body: 'x', anchor: ANCHOR, status: 'pending', createdAt: 1, images: ['c-abcd1234-1.png'] }, { 'c-abcd1234-1.png': big }))
  assert.equal(result.droppedImages, 1)
  assert.equal((await readComments(to, result.slug)).comments[0]!.images, undefined)
})

test('an import cannot write a file into .comments/ that is not a comment image name', async () => {
  const from = makeRoot(['minimal'])
  const to = makeRoot([])
  const zip = zipWith(from, { id: 'c-abcd1234', number: 1, body: 'x', anchor: ANCHOR, status: 'pending', createdAt: 1 }, { 'evil.html': Buffer.from('<script>1</script>'), 'c-abcd1234-1.png': PNG })
  const result = await importDesign(to, zip)
  assert.ok(!existsSync(path.join(to, 'fishbone-design', result.slug, '.comments')))
})

test('.comments/ is not a design, causes no change notice of its own, and does not stop an older canvas from being renamed', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  await addComment(root, 'minimal', 'x', ANCHOR, 1, [png])
  assert.deepEqual(await listSlugs(root), ['minimal'])
  assert.equal((await readManifest(root, 'minimal')).manifest?.artboards.length, 1)
  // The watcher drops dot segments before it reports, so the picture's write is not a notice; comments.json is.
  assert.deepEqual(summarizePaths(['minimal/comments.json']), { slugs: ['minimal'], list: false })
  renameSync(path.join(root, 'fishbone-design'), path.join(root, 'design'))
  assert.deepEqual(await migrateCanvas(root, root), { moved: true, from: 'design' })
  assert.equal(readdirSync(folder(root)).length, 1)
})

test('the request names each image by its path from the workspace root and says to look at it', () => {
  const comment = { id: 'c-ab12cd34', number: 1, body: 'Like this', anchor: ANCHOR, status: 'pending' as const, createdAt: 1, images: ['c-ab12cd34-1.png', 'c-ab12cd34-2.jpg'] }
  const text = formatComment(comment, null, 'minimal')
  assert.match(text, /^  Image: fishbone-design\/minimal\/\.comments\/c-ab12cd34-1\.png$/m)
  assert.match(text, /^  Image: fishbone-design\/minimal\/\.comments\/c-ab12cd34-2\.jpg$/m)
  assert.match(text, /Look at those images before you change anything/)
  assert.ok(!/Image:/.test(formatComment({ ...comment, images: undefined }, null, 'minimal')))
  assert.match(commentsPrompt('minimal', null, [comment]), /Image: fishbone-design\/minimal\/\.comments\/c-ab12cd34-1\.png/)
})

// ---- Through the worker's requests ----

test('images arrive in parts with the comment, are checked by the worker, and read back in pieces', async () => {
  const root = makeRoot(['minimal'])
  const { worker } = await boot(root)
  const big = Buffer.concat([PNG, Buffer.alloc(200_000, 7)])
  const first = await upload(worker, big, 5000)
  const second = await upload(worker, JPEG)
  const { comment } = await worker.request('dc.comment.add', { ws: 'w1', slug: 'minimal', body: 'x', anchor: ANCHOR, uploads: [first, second] })
  assert.equal(comment.images!.length, 2)
  const pieces: string[] = []
  let offset = 0
  let transfer: string | undefined
  for (;;) {
    const part = await worker.request('dc.comment.image', { ws: 'w1', slug: 'minimal', image: comment.images![0], offset, transfer })
    assert.equal(part.type, 'image/png')
    pieces.push(part.chunk)
    transfer = part.transfer
    if (part.done) break
    offset = part.offset
  }
  assert.ok(pieces.length > 1)
  assert.ok(Buffer.from(pieces.join(''), 'base64').equals(big))
  const updated = await worker.request('dc.comment.update', { ws: 'w1', slug: 'minimal', id: comment.id, removeImages: [comment.images![0]] })
  assert.equal(updated.comment.images!.length, 1)
  await worker.deactivate()
})

test('a request cannot name a path: names and ids that are not the worker\'s form are refused', async () => {
  const root = makeRoot(['minimal'])
  const { worker } = await boot(root)
  const bad = (e: any) => e.code === 'invalid_params'
  for (const image of ['../design.json', '../../etc/passwd', 'c-abcd-1.svg', '/x.png']) {
    await assert.rejects(worker.request('dc.comment.image', { ws: 'w1', slug: 'minimal', image, offset: 0 }), bad)
    await assert.rejects(worker.request('dc.comment.update', { ws: 'w1', slug: 'minimal', id: 'c-abcd1234', removeImages: [image] }), bad)
  }
  await assert.rejects(worker.request('dc.comment.image', { ws: 'w1', slug: '../x', image: 'c-abcd1234-1.png', offset: 0 }), bad)
  await assert.rejects(worker.request('dc.comment.add', { ws: 'w1', slug: 'minimal', body: 'x', anchor: ANCHOR, uploads: ['a', 'b', 'c', 'd'] }), bad)
  await worker.deactivate()
})

test('an upload that is not an image, or is over 5 MB, makes no comment and says why', async () => {
  const root = makeRoot(['minimal'])
  const { worker } = await boot(root)
  const text = await upload(worker, SVG)
  await assert.rejects(worker.request('dc.comment.add', { ws: 'w1', slug: 'minimal', body: 'x', anchor: ANCHOR, uploads: [text] }), (e: any) => e.code === 'invalid_params' && /Only PNG, JPEG, WebP and GIF/.test(e.message))
  const big = await upload(worker, Buffer.concat([PNG, Buffer.alloc(COMMENT_IMAGE_MAX_BYTES, 1)]))
  await assert.rejects(worker.request('dc.comment.add', { ws: 'w1', slug: 'minimal', body: 'x', anchor: ANCHOR, uploads: [big] }), (e: any) => /over 5 MB/.test(e.message))
  assert.deepEqual((await readComments(root, 'minimal')).comments, [])
  await worker.deactivate()
})
