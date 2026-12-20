import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { manifestSchema, CANVAS_ENTRY, REQUESTS_DIR, CLI_FILE } from './design.ts'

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
