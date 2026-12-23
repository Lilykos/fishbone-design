import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { manifestSchema, caseClash, CANVAS_ENTRY, REQUESTS_DIR, CLI_FILE } from './design.ts'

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
