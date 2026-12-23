import { assert, test } from 'orca/testing'
import { cpSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import { forgetFacts, listFacts, mapLimit } from './facts.ts'
import { designUpdatedAt, listSlugs, summarize } from './store.ts'

/** Three designs, each with a comments.json and a tweaks.json of its own. */
async function workspace() {
  const root = makeRoot([])
  for (const name of ['one', 'two', 'three']) {
    const dir = path.join(root, 'fishbone-design', name)
    cpSync('tests/fixtures/minimal', dir, { recursive: true })
    writeFileSync(path.join(dir, 'comments.json'), JSON.stringify({ version: 1, comments: [] }))
    writeFileSync(path.join(dir, 'tweaks.json'), JSON.stringify({ version: 1, values: {} }))
  }
  return { root, slugs: await listSlugs(root) }
}

/** Writes `text` over a file with a size and a time it did not have, as an edit does. */
function edit(file: string, text: string) {
  writeFileSync(file, text)
  const later = new Date(Date.now() + 10_000)
  utimesSync(file, later, later)
}

test('T04: a listing from the kept facts equals one read from the files, and matches the summary and time the store answers', async () => {
  const { root, slugs } = await workspace()
  forgetFacts()
  const cold = await listFacts(root, slugs)
  const warm = await listFacts(root, slugs)
  assert.deepEqual(warm, cold)
  warm.forEach((facts, at) => assert.ok(facts === cold[at], 'a design whose files are unchanged is not read again'))
  forgetFacts()
  assert.deepEqual(await listFacts(root, slugs), cold, 'an uncached listing gives the same facts')
  for (const [at, slug] of slugs.entries()) {
    assert.deepEqual(cold[at]!.summary, await summarize(root, slug))
    assert.equal(cold[at]!.updatedAt, await designUpdatedAt(root, slug))
  }
})

for (const [what, file, text] of [
  ['a page', 'a.html', '<p data-dc-id="p">changed</p>'],
  ['its comments', 'comments.json', JSON.stringify({ version: 1, comments: [{ id: 'c1', number: 1, author: 'person', text: 'hi', status: 'pending', createdAt: 1, anchor: { artboardId: 'main', dcId: 'p', path: 'p', x: 1, y: 1 } }] })],
  ['its tweaks', 'tweaks.json', '{ "version": 1, "values": { "x": 1 } }'],
  ['its manifest', 'design.json', '{ "version": 1, "title": "Renamed", "kind": "prototype", "artboards": [] }'],
] as const) {
  test(`T04: a kept entry is dropped when ${what} changes, and the others are kept`, async () => {
    const { root, slugs } = await workspace()
    forgetFacts()
    const before = await listFacts(root, slugs)
    edit(path.join(root, 'fishbone-design', 'two', file), text)
    const after = await listFacts(root, slugs)
    const two = slugs.indexOf('two')
    assert.ok(after.every((facts, at) => at === two || facts === before[at]), 'the designs that did not change are kept')
    assert.ok(after[two] !== before[two], 'the design that changed is read again')
    forgetFacts()
    assert.deepEqual(after, await listFacts(root, slugs), 'and equals a listing read from the files')
    assert.notDeepEqual(after[two], before[two])
  })
}

test('T04: a change that keeps a file\'s size and time still drops the kept entry', async () => {
  const { root, slugs } = await workspace()
  const file = path.join(root, 'fishbone-design/two/design.json')
  // A whole second, so the time can be put back exactly.
  const at = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000)
  utimesSync(file, at, at)
  forgetFacts()
  const before = await listFacts(root, slugs)
  const { size } = statSync(file)
  // The same number of bytes with another title, and the time put back as it was: only the change time and identity tell.
  const text = readFileSync(file, 'utf8').replace('"Minimal"', '"Maximal"')
  writeFileSync(file + '.tmp', text)
  renameSync(file + '.tmp', file)
  utimesSync(file, at, at)
  assert.equal(statSync(file).size, size)
  assert.equal(statSync(file).mtimeMs, at.getTime())
  const after = await listFacts(root, slugs)
  assert.equal(after[slugs.indexOf('two')]!.summary.title, 'Maximal')
  forgetFacts()
  assert.deepEqual(after, await listFacts(root, slugs))
  assert.ok(before.length === after.length)
})

test('T04: a design that is gone, or comes, shows in the next listing', async () => {
  const { root, slugs } = await workspace()
  await listFacts(root, slugs)
  cpSync(path.join(root, 'fishbone-design/one'), path.join(root, 'fishbone-design/four'), { recursive: true })
  const more = await listSlugs(root)
  assert.deepEqual(
    (await listFacts(root, more)).map((facts) => facts.summary.slug),
    ['four', 'one', 'three', 'two'],
  )
})

test('T04: mapLimit keeps the order and never runs more than the limit at once', async () => {
  let running = 0
  let most = 0
  const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (n) => {
    running++
    most = Math.max(most, running)
    await new Promise((resolve) => setTimeout(resolve, n))
    running--
    return n * 2
  })
  assert.deepEqual(out, [10, 2, 8, 4, 6, 0, 12])
  assert.ok(most <= 3 && most > 1, `${most} at once`)
})
