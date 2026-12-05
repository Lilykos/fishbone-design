// RR2-2: the panel's caches of fetched pages (covers, checklist previews) have a total budget, not only a count.
import { assert, test } from 'orca/testing'
import { PageCache } from './page-cache.ts'

const page = (chars: number) => 'x'.repeat(chars)

test('RR2-2: pages over the total budget push the least recently used out, though the count is far from its cap', async () => {
  const cache = new PageCache<string>({ maxEntries: 40, maxChars: 100, sizeOf: (text) => text.length })
  let loads = 0
  const load = (chars: number) => () => (loads++, Promise.resolve(page(chars)))
  await cache.get('a', load(60))
  await cache.get('b', load(30))
  await cache.get('a', load(60)) // a is now the most recent
  await cache.get('c', load(30)) // 120 > 100: b, the least recent, goes
  assert.equal(loads, 3)
  assert.equal(cache.chars, 90)
  await cache.get('a', load(60))
  await cache.get('c', load(30))
  assert.equal(loads, 3, 'a and c are still kept')
  await cache.get('b', load(30))
  assert.equal(loads, 4, 'b was dropped and is fetched again')
})

test('RR2-2: one page bigger than the whole budget is kept alone, and the others go', async () => {
  const cache = new PageCache<string>({ maxEntries: 40, maxChars: 100, sizeOf: (text) => text.length })
  await cache.get('a', async () => page(50))
  await cache.get('huge', async () => page(500))
  assert.equal(cache.chars, 500)
  let again = 0
  await cache.get('huge', async () => (again++, page(500)))
  await cache.get('a', async () => (again++, page(50)))
  assert.equal(again, 1, 'huge is still kept; a was dropped')
})

test('the count cap still applies, a failed or empty load is forgotten, and keep drops what is no longer live', async () => {
  const cache = new PageCache<string>({ maxEntries: 2, maxChars: 1000, sizeOf: (text) => text.length })
  await cache.get('a', async () => 'a')
  await cache.get('b', async () => 'b')
  await cache.get('c', async () => 'c')
  let loads = 0
  await cache.get('a', async () => (loads++, 'a'))
  assert.equal(loads, 1, 'a went when c came: two at most')
  await cache.get('gone', async () => null)
  await cache.get('gone', async () => (loads++, 'now'))
  assert.equal(loads, 2)
  await assert.rejects(cache.get('bad', async () => { throw new Error('no') }))
  await cache.get('bad', async () => (loads++, 'ok'))
  assert.equal(loads, 3)
  cache.keep(new Set(['bad']))
  await cache.get('gone', async () => (loads++, 'now'))
  assert.equal(loads, 4)
  assert.equal(cache.chars, 'ok'.length + 'now'.length)
})
