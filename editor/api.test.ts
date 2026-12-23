import { assert, test } from 'orca/testing'
import { createApi, readChunks, type Requester } from './api.ts'
import { t } from './i18n.ts'
import { CHUNK } from '../shared/protocol.ts'

const meta = {
  slug: 'x', manifest: null, error: null, comments: [], tweakValues: {}, version: 'v',
  artboards: [{ id: 'a', title: 'A', file: 'a.html', width: 390, html: null, error: null, version: '1', source: 's' }]
}

test('getDesign assembles each page from chunks', async () => {
  const page = 'p'.repeat(CHUNK * 2 + 10)
  const offsets: number[] = []
  const request: Requester = async (name, input: any) => {
    if (name === 'dc.design') return meta
    if (name === 'dc.artboard') {
      offsets.push(input.offset)
      const end = Math.min(page.length, input.offset + CHUNK)
      return { chunk: page.slice(input.offset, end), offset: end, total: page.length, done: end >= page.length, version: '1', source: 's', error: null }
    }
    throw new Error(`unexpected ${name}`)
  }
  const view = await createApi('w1', request).getDesign('x')
  assert.equal(view.artboards[0]!.html, page)
  assert.deepEqual(offsets, [0, CHUNK, 2 * CHUNK])
})

test('a page error comes through with no html', async () => {
  const request: Requester = async (name) =>
    name === 'dc.design' ? meta : { chunk: '', offset: 0, total: 0, done: true, version: 'missing', source: 'missing', error: 'a.html is missing' }
  const view = await createApi('w1', request).getDesign('x')
  assert.equal(view.artboards[0]!.html, null)
  assert.equal(view.artboards[0]!.error, 'a.html is missing')
})

test('every call names the workspace', async () => {
  const seen: any[] = []
  const request: Requester = async (name, input) => { seen.push([name, input]); return { comment: { id: 'c-1' } } }
  await createApi('w9', request).addComment('x', 'hi', {} as any)
  assert.deepEqual(seen[0], ['dc.comment.add', { ws: 'w9', slug: 'x', body: 'hi', anchor: {} }])
})

test('sendToAgent asks the sheet first and sends nothing when cancelled', async () => {
  const seen: string[] = []
  const request: Requester = async (name) => { seen.push(name); return {} }
  const asked: any[] = []
  const api = createApi('w1', request, { confirm: async (req) => { asked.push(req); return false } })
  await assert.rejects(api.sendToAgent({ text: 'Fix', kind: 'comments', slug: 'x' }), (e: any) => e.cancelled === true)
  assert.deepEqual(asked, [{ text: 'Fix', kind: 'comments', slug: 'x' }])
  assert.deepEqual(seen, [])
})

test('startDesign hands the sheet the brief, with no design slug', async () => {
  const asked: any[] = []
  const api = createApi('w1', async () => ({}), { confirm: async (req) => { asked.push(req); return true } })
  await api.startDesign('A pricing page')
  assert.equal(asked[0].slug, null)
  assert.equal(asked[0].kind, 'new')
  assert.equal(asked[0].brief, 'A pricing page')
  assert.match(asked[0].text, /A pricing page/)
})

test('a page that changes mid-load is fetched again, never mixed', async () => {
  let loads = 0
  const request: Requester = async (name, input: any) => {
    if (name === 'dc.design') return meta
    if (input.offset === 0) loads++
    // First load: chunk 0 is v1, chunk 1 is v2 (the agent wrote in between). Second load: all v2.
    const version = loads === 1 && input.offset === 0 ? 'v1' : 'v2'
    const text = `${version}-${input.offset === 0 ? 'a' : 'b'}`
    return { chunk: text, offset: input.offset + 1, total: 2, done: input.offset === 1, version, source: version, error: null }
  }
  const view = await createApi('w1', request).getDesign('x')
  assert.equal(view.artboards[0]!.html, 'v2-av2-b')
  assert.equal(view.artboards[0]!.version, 'v2')
})

// C6: a chunked read is one whole transfer or a failure, never pieces of two or a part of one.
test('C6: readChunks fails after its tries when every attempt mixes transfers, rather than joining them', async () => {
  let n = 0
  const fetch = async (offset: number) => {
    n++
    return offset === 0
      ? { chunk: '<old', offset: 4, done: false, version: `v${n}`, transfer: `t${n}` }
      : { chunk: 'NEW', offset: 7, done: true, version: `changed${n}`, transfer: `other${n}` }
  }
  await assert.rejects(readChunks(fetch), (e: any) => /^\[transfer_changed\]/.test(e.message))
  assert.equal(n, 8, 'four tries of two pieces each')
})

test('C6: readChunks starts over when a piece comes from another transfer, and returns the whole of one', async () => {
  const answers = [
    { chunk: 'aa', offset: 2, done: false, version: 'v1', transfer: 't1' },
    { chunk: '', offset: 0, done: false, version: 'gone', transfer: 'x' },
    { chunk: 'bb', offset: 2, done: false, version: 'v2', transfer: 't2' },
    { chunk: 'cc', offset: 4, done: true, version: 'v2', transfer: 't2' },
  ]
  const asked: Array<[number, unknown]> = []
  const { text, last } = await readChunks(async (offset, transfer) => (asked.push([offset, transfer]), answers.shift()!))
  assert.equal(text, 'bbcc')
  assert.equal(last.done, true)
  assert.deepEqual(asked, [[0, undefined], [2, 't1'], [0, undefined], [2, 't2']], 'later pieces name the transfer the first one began')
})

test('C6: readChunks fails on a piece that is not done and does not move on', async () => {
  await assert.rejects(readChunks(async () => ({ chunk: '', offset: 0, done: false, version: 'v', transfer: 't' })), (e: any) => /^\[transfer_changed\]/.test(e.message))
})

test('C6: a page that keeps changing while it loads shows as a page that could not load, not as part of a page', async () => {
  let n = 0
  const request: Requester = async (name, input: any) => {
    if (name === 'dc.design') return meta
    n++
    return input.offset === 0
      ? { chunk: '<old', offset: 4, total: 7, done: false, version: `v${n}`, transfer: `t${n}`, source: 's', error: null }
      : { chunk: 'NEW', offset: 7, total: 7, done: true, version: `w${n}`, transfer: `u${n}`, source: 's', error: null }
  }
  const view = await createApi('w1', request).getDesign('x')
  assert.equal(view.artboards[0]!.html, null)
  assert.equal(view.artboards[0]!.error, t('pageChanging'))
})

test('S4: the pages the editor keeps between loads stay within their budget', async () => {
  const fetched: string[] = []
  const request: Requester = async (name, input: any) => {
    if (name === 'dc.design') return { ...meta, slug: input.slug, artboards: [{ ...meta.artboards[0]!, version: input.slug }] }
    fetched.push(input.slug)
    return { chunk: input.slug.repeat(40), offset: 40, total: 40, done: true, version: input.slug, transfer: 't', source: 's', error: null }
  }
  const api = createApi('w1', request, {}, { pageCacheChars: 100 })
  for (const slug of ['a', 'b', 'c']) await api.getDesign(slug)
  await api.getDesign('c')
  assert.deepEqual(fetched, ['a', 'b', 'c'], 'the newest page is still kept')
  await api.getDesign('a')
  assert.deepEqual(fetched, ['a', 'b', 'c', 'a'], 'the oldest was let go to stay within 100 characters')
})

test('a comment\'s images go up in parts first, and the comment names their upload ids', async () => {
  const seen: Array<[string, any]> = []
  let n = 0
  const request: Requester = async (name, input) => {
    seen.push([name, input])
    if (name === 'dc.image.begin') return { id: `u${++n}` }
    if (name === 'dc.comment.add' || name === 'dc.comment.update') return { comment: { id: 'c-1' } }
    return {}
  }
  const api = createApi('w1', request)
  const big = new File([new Uint8Array(CHUNK)], 'a.png', { type: 'image/png' })
  const small = new File([new Uint8Array(5)], 'b.png', { type: 'image/png' })
  await api.addComment('x', 'hi', {} as any, [big, small])
  const parts = seen.filter(([name]) => name === 'dc.image.part')
  assert.ok(parts.length >= 3, 'the big one needed more than one part')
  assert.ok(parts.every(([, input]) => input.part.length <= CHUNK))
  assert.deepEqual(seen.find(([name]) => name === 'dc.comment.add')![1].uploads.sort(), ['u1', 'u2'])
  assert.ok(!seen.some(([name]) => name === 'dc.image.commit'), 'the comment, not a commit, stores them')
  seen.length = 0
  await api.updateComment('x', 'c-1', { body: 'b', addImages: [small], removeImages: ['c-1-1.png'] })
  const update = seen.find(([name]) => name === 'dc.comment.update')![1]
  assert.deepEqual([update.uploads, update.removeImages], [['u3'], ['c-1-1.png']])
  seen.length = 0
  await api.updateComment('x', 'c-1', { body: 'b' })
  assert.deepEqual(seen[0]![1], { ws: 'w1', slug: 'x', id: 'c-1', body: 'b' }, 'no images, no extra fields')
})

test('a comment image is read in chunks of one transfer and comes back as base64 with its type', async () => {
  const data = 'QUJD'.repeat(CHUNK / 2)
  const request: Requester = async (name, input: any) => {
    assert.equal(name, 'dc.comment.image')
    const end = Math.min(data.length, input.offset + CHUNK)
    return { chunk: data.slice(input.offset, end), offset: end, total: data.length, done: end >= data.length, transfer: 't1', type: 'image/png' }
  }
  const got = await createApi('w1', request).commentImage!('x', 'c-ab12-1.png')
  assert.equal(got.type, 'image/png')
  assert.equal(got.base64, data)
})
