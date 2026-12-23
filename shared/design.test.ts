import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { anchorSchema, commentsFileSchema, manifestSchema, caseClash, CANVAS_ENTRY, REQUESTS_DIR, CLI_FILE } from './design.ts'

const board = (id: string) => ({ id, title: id, file: `${id}.html`, width: 390 })

test('parses the sample manifest', () => {
  const m = manifestSchema.parse(JSON.parse(readFileSync('tests/fixtures/sample-alternatives/design.json', 'utf8')))
  assert.equal(m.artboards.length, 6)
})

test('rejects duplicate artboard ids', () => {
  const r = manifestSchema.safeParse({ version: 1, title: 't', kind: 'other', artboards: [board('x'), { ...board('x'), file: 'y.html' }] })
  assert.equal(r.success, false)
})

test('names the Orca-specific files', () => {
  assert.equal(CANVAS_ENTRY, 'canvas.design.json')
  assert.equal(REQUESTS_DIR, '.requests')
  assert.equal(CLI_FILE, '.canvas/dc.mjs')
})

test('a design.json whose title has a newline still opens (T04: the read schema is not tightened)', () => {
  assert.equal(manifestSchema.safeParse({ version: 1, title: 'Two\nlines', kind: 'other', artboards: [board('a')] }).success, true)
  assert.equal(manifestSchema.safeParse({ version: 1, title: 'Two\nlines', kind: 'other', artboards: [{ ...board('a'), title: 'A\nB' }] }).success, true)
})

test('T28: two artboard files that differ only by case are a clash, and a design on disk with them still parses', () => {
  assert.deepEqual(caseClash(['a.html', 'b.html']), null)
  assert.deepEqual(caseClash(['a.html', 'B.html', 'A.html']), ['a.html', 'A.html'])
  assert.deepEqual(caseClash(['same.html', 'same.html']), null, 'the same name twice is the schema\'s duplicate, not a clash')
  assert.deepEqual(caseClash(['caf\u00e9.html', 'cafe\u0301.html']), ['caf\u00e9.html', 'cafe\u0301.html'], 'one accent encoded two ways is one name on macOS')
  const pair = { version: 1, title: 'Two cases', kind: 'other', artboards: [board('a'), { ...board('b'), file: 'A.html' }] }
  assert.equal(manifestSchema.safeParse(pair).success, true, 'the schema does not refuse it: a design already on disk still opens')
})

const oldAnchor = { artboardId: 'a', path: 'body > h1:nth-of-type(1)', tag: 'h1', text: 'Hi', html: '<h1>Hi</h1>', rect: { x: 0, y: 0, width: 10, height: 10 } }

test('T05: a comments.json written without regions still parses, and a region is kept', () => {
  const file = { version: 1, nextNumber: 2, comments: [{ id: 'c-abcd1234', number: 1, body: 'x', anchor: oldAnchor, status: 'pending', createdAt: 1 }] }
  assert.equal(commentsFileSchema.safeParse(file).success, true)
  const region = { x: 10, y: 20, width: 300, height: 200 }
  assert.deepEqual(anchorSchema.parse({ ...oldAnchor, region }).region, region)
})

test('T05: a region that is negative, empty, not a number or too large is refused', () => {
  for (const region of [{ x: -1, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 5 }, { x: 0, y: 0, width: 5 }, { x: 0, y: 0, width: 5, height: 2_000_000 }, { x: 'a', y: 0, width: 5, height: 5 }, { x: Number.NaN, y: 0, width: 5, height: 5 }]) {
    assert.equal(anchorSchema.safeParse({ ...oldAnchor, region }).success, false, JSON.stringify(region))
  }
})

test('T07: a comment with a thread parses; one past 20 entries or with an unknown speaker does not', () => {
  const base = { id: 'c-abcd1234', number: 1, body: 'x', anchor: oldAnchor, status: 'pending', createdAt: 1 }
  const entry = { by: 'you', text: 'again', at: 2 }
  assert.equal(commentsFileSchema.safeParse({ version: 1, nextNumber: 2, comments: [{ ...base, thread: [entry] }] }).success, true)
  assert.equal(commentsFileSchema.safeParse({ version: 1, nextNumber: 2, comments: [{ ...base, thread: Array(21).fill(entry) }] }).success, false)
  assert.equal(commentsFileSchema.safeParse({ version: 1, nextNumber: 2, comments: [{ ...base, thread: [{ ...entry, by: 'bot' }] }] }).success, false)
})
