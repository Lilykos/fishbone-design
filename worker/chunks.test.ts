import { assert, test } from 'orca/testing'
import { BoundedCache, CHUNK, sliceChunk, Transfers, UploadBuffer } from './chunks.ts'

test('sliceChunk reassembles a 2 MB string exactly', () => {
  const text = 'abcdefghij'.repeat(200_000)
  let offset = 0
  let joined = ''
  for (;;) {
    const part = sliceChunk(text, offset)
    assert.ok(part.chunk.length <= CHUNK)
    assert.equal(part.total, text.length)
    joined += part.chunk
    offset = part.offset
    if (part.done) break
  }
  assert.equal(joined, text)
})

test('sliceChunk reassembles emoji exactly and never ends a piece inside a surrogate pair', () => {
  // The odd 'a' moves the pairs to odd offsets, so a plain CHUNK boundary falls between the halves.
  const text = '😀'.repeat(150_000) + 'a' + '🎉'.repeat(150_000)
  let offset = 0
  let joined = ''
  for (;;) {
    const part = sliceChunk(text, offset)
    assert.ok(part.chunk.length <= CHUNK)
    if (!part.done) {
      const last = part.chunk.charCodeAt(part.chunk.length - 1)
      assert.ok(last < 0xd800 || last > 0xdbff, `chunk ends in a high surrogate at ${part.offset}`)
    }
    joined += part.chunk
    offset = part.offset
    if (part.done) break
  }
  assert.equal(joined, text)
})

test('sliceChunk of an empty string is one done chunk', () => {
  assert.deepEqual(sliceChunk('', 0), { chunk: '', offset: 0, total: 0, done: true })
})

test('UploadBuffer joins parts and forgets taken ids', () => {
  const buffers = new UploadBuffer()
  const id = buffers.begin()
  buffers.append(id, 'ab')
  buffers.append(id, 'cd')
  assert.equal(buffers.take(id), 'abcd')
  assert.throws(() => buffers.take(id))
})

test('UploadBuffer refuses an upload past its cap', () => {
  const buffers = new UploadBuffer(10)
  const id = buffers.begin()
  buffers.append(id, '12345')
  assert.throws(() => buffers.append(id, '123456'))
})

test('S4: a bounded cache keeps what it holds within its size budget, dropping the oldest first', () => {
  let now = 0
  const cache = new BoundedCache<string>({ ttlMs: 60_000, maxSize: 10, now: () => now })
  cache.set('a', 'aaaa', 4)
  cache.set('b', 'bbbb', 4)
  cache.set('c', 'cccc', 4)
  assert.equal(cache.size, 8)
  assert.equal(cache.get('a'), undefined, 'the oldest went to make room')
  assert.equal(cache.get('c'), 'cccc')
  cache.set('huge', 'x'.repeat(50), 50)
  assert.equal(cache.size, 50, 'one entry over the whole budget is kept alone')
  now = 61_000
  assert.equal(cache.get('huge'), undefined, 'and only for its time')
  assert.equal(cache.size, 0)
})

test('C6: transfers cut every piece of a read from its own snapshot, and a gone one says so', async () => {
  const transfers = new Transfers<{ v: string }>({ ttlMs: 60_000, maxSize: 10 * CHUNK, now: () => 0 }, { v: '' })
  let text = 'a'.repeat(CHUNK + 5)
  const first = await transfers.piece(undefined, 0, async () => ({ text, meta: { v: '1' } }))
  text = 'b'.repeat(CHUNK + 5)
  const other = await transfers.piece(undefined, 0, async () => ({ text, meta: { v: '2' } }))
  assert.notEqual(first.transfer, other.transfer)
  const rest = await transfers.piece(first.transfer, first.offset, async () => assert.fail('a later piece never renders'))
  assert.equal(rest.chunk, 'aaaaa')
  assert.equal(rest.v, '1')
  const gone = await transfers.piece(first.transfer, first.offset, async () => assert.fail('a later piece never renders'))
  assert.deepEqual([gone.chunk, gone.done, gone.transfer], ['', false, ''], 'a finished read is dropped')
})
