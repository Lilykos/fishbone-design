import { assert, test } from 'orca/testing'
import { safeFileName } from './file-names.ts'

test('a title becomes a file name every platform accepts', () => {
  assert.equal(safeFileName('Landing page', 'design'), 'Landing page')
  assert.equal(safeFileName('Q3: plan / budget?', 'design'), 'Q3- plan - budget')
  assert.equal(safeFileName('a<b>c"d|e*f\\g', 'design'), 'a-b-c-d-e-f-g')
  assert.equal(safeFileName('  .. trailing dots...  ', 'design'), 'trailing dots')
  assert.equal(safeFileName('tab\tand\nnewline\u0000', 'design'), 'tab-and-newline')
  assert.equal(safeFileName('Café · naïve', 'design'), 'Café · naïve')
})

test('a name nothing is left of, or one Windows reserves, falls back', () => {
  for (const title of ['', '???', '...', 'CON', 'nul', 'Com1', 'lpt9.txt', '  ']) assert.equal(safeFileName(title, 'fallback'), 'fallback', title)
  assert.equal(safeFileName('console', 'fallback'), 'console')
})

test('a long title is cut by characters, never in the middle of one', () => {
  const name = safeFileName('😀'.repeat(200), 'design', 80)
  assert.equal(Array.from(name).length, 80)
  assert.ok(!/[\ud800-\udbff]$/.test(name))
})
