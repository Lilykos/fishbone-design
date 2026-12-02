import { assert, test } from 'orca/testing'
import { COLUMN_GAP, fitLabel, fitView, groupHeadings, keepCenter, keepCentered, labelRoom, labelSpaceFor, layoutBoards, maxRowWidth, type BoardSize } from './layout.ts'

const boards = (n: number, width: number, group?: string, prefix = 'b'): BoardSize[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, width, height: 900, ...(group ? { group } : {}) }))

function rowsOf(placed: { y: number; x: number; width: number }[]) {
  const rows = new Map<number, { x: number; width: number }[]>()
  for (const p of placed) rows.set(p.y, [...(rows.get(p.y) ?? []), p])
  return [...rows.values()]
}

test('19 wide artboards in one group wrap into rows no wider than the limit', () => {
  const input = boards(19, 1440, 'Identity')
  const placed = layoutBoards(input)
  const limit = maxRowWidth(input)
  const rows = rowsOf(placed)
  assert.ok(rows.length >= 5, `rows: ${rows.length}`)
  for (const row of rows) {
    const right = Math.max(...row.map((b) => b.x + b.width))
    assert.ok(right <= limit, `row width ${right} > ${limit}`)
  }
  assert.equal(rows[0]!.length, 3)
})

test('two small groups share one row', () => {
  const placed = layoutBoards([...boards(3, 390, 'Mac', 'm'), ...boards(3, 390, 'iPhone', 'i')])
  assert.equal(rowsOf(placed).length, 1)
})

test('a group that does not fit beside the previous one starts a new row', () => {
  const placed = layoutBoards([...boards(2, 1440, 'Mac', 'm'), ...boards(3, 1440, 'Wide', 'w')])
  assert.equal(rowsOf(placed).length, 2)
})

test('dragged boards keep their spot', () => {
  const placed = layoutBoards([{ id: 'p', width: 390, height: 800, x: 5000, y: 7000 }, ...boards(1, 390)])
  assert.deepEqual(placed.find((b) => b.id === 'p'), { id: 'p', x: 5000, y: 7000, width: 390, height: 800 })
})

const mono = (s: string) => s.length * 7

test('fitLabel drops the size, then ellipsizes the title, but never below 8 characters', () => {
  const parts = { title: '01 · Reading Desk · iPhone', size: '390 × 844' }
  assert.deepEqual(fitLabel(parts, 1000, mono), { title: parts.title, size: true })
  assert.deepEqual(fitLabel(parts, mono(parts.title) + 2, mono), { title: parts.title, size: false })
  const cut = fitLabel(parts, 97, mono)
  assert.equal(cut.size, false)
  assert.ok(mono(cut.title) <= 97, cut.title)
  assert.ok(cut.title.startsWith('01 · Rea') && cut.title.endsWith('…'), cut.title)
  // Almost no room: the first 8 characters stay (the floor wins over the room).
  assert.equal(fitLabel(parts, 20, mono).title, '01 · Rea…')
  assert.equal(fitLabel({ title: 'Board 3', size: '390 × 844' }, 30, mono).title, 'Board 3')
})

test('labelRoom gives a label at least 120 px, but stops at the next label', () => {
  assert.equal(labelRoom(55), 120)
  assert.equal(labelRoom(300), 300)
  assert.equal(labelRoom(55, 70), 70)
  assert.equal(labelRoom(55, 400), 120)
})

test('groupHeadings: one per group in manifest order, with its count, above its first row', () => {
  const input = [...boards(3, 390, 'Phones', 'p'), ...boards(2, 1440, 'Desktops', 'd')]
  const space = 40
  const placed = layoutBoards(input, undefined, space)
  const heads = groupHeadings(input, placed, space)
  assert.deepEqual(heads.map((h) => [h.group, h.count]), [['Phones', 3], ['Desktops', 2]])
  const first = placed.find((p) => p.id === 'p0')!
  assert.equal(heads[0]!.x, first.x)
  assert.equal(heads[0]!.y, first.y - 2 * space)
  // The heading never sits on top of the label row above.
  assert.ok(heads[0]!.y >= 0)
})

test('keepCentered centres content that still fits, else keeps the centre point', () => {
  const content = { x: 0, y: 0, width: 4000, height: 2000 }
  const next = keepCentered({ x: 10, y: 40, zoom: 0.1 }, content, { width: 900, height: 700 }, { width: 1200, height: 700 })
  assert.equal(next.x + (content.x + content.width / 2) * 0.1, 600)
  const big = keepCentered({ x: 100, y: 50, zoom: 1 }, content, { width: 1400, height: 900 }, { width: 1100, height: 900 })
  assert.deepEqual(big, keepCenter({ x: 100, y: 50, zoom: 1 }, { width: 1400, height: 900 }, { width: 1100, height: 900 }))
})

test('keepCenter keeps zoom and the point at the centre when the viewport resizes', () => {
  const view = { x: 100, y: 50, zoom: 0.25 }
  const next = keepCenter(view, { width: 1400, height: 900 }, { width: 1100, height: 900 })
  assert.equal(next.zoom, 0.25)
  // The world point under the old centre is under the new centre.
  const worldX = (700 - view.x) / view.zoom
  assert.equal(next.x + worldX * next.zoom, 550)
  assert.equal(next.y, 50)
})

void COLUMN_GAP

test('rows leave the asked label space above each row', () => {
  const input = boards(4, 1440, 'Identity')
  const tight = rowsOf(layoutBoards(input, 4600, 32))
  const roomy = rowsOf(layoutBoards(input, 4600, 300))
  assert.equal(tight.length, 2)
  const gapOf = (rows: ReturnType<typeof rowsOf>, placed: ReturnType<typeof layoutBoards>) => {
    const ys = [...new Set(placed.map((p) => p.y))].sort((a, b) => a - b)
    return ys[1]! - ys[0]!
  }
  assert.equal(gapOf(roomy, layoutBoards(input, 4600, 300)) - gapOf(tight, layoutBoards(input, 4600, 32)), 2 * 268)  // a grouped design reserves a second label space for the heading
})

test('labelSpaceFor keeps a label readable on screen at any zoom', () => {
  assert.equal(labelSpaceFor(1), 32)
  assert.ok(labelSpaceFor(0.08) * 0.08 >= 24)
})

test('with a viewport aspect, rows widen to match the viewport shape', () => {
  const input = boards(19, 1440, 'Identity').map((b) => ({ ...b, height: 1100 }))
  const wide = rowsOf(layoutBoards(input, maxRowWidth(input, 1.6)))
  assert.equal(wide[0]!.length, 6)
  // Never narrower than the default.
  assert.ok(maxRowWidth(input, 0.2) >= maxRowWidth(input))
})

test('fitLabel cuts a title between characters, never inside an emoji or ZWJ sequence', () => {
  const family = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'
  const title = `${family}${family}${family} Family`
  const characters = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length
  const cut = fitLabel({ title, size: '1 × 1' }, 49, (text) => characters(text) * 7, 1)
  assert.equal(cut.title, `${family}${family}${family} Fa…`)
  assert.equal(cut.size, false)
})

test('a tall single artboard fits its width and is top-aligned instead of cropped at the zoom floor', () => {
  const view = fitView({ x: 0, y: 0, width: 1440, height: 20_000 }, 1000, 800)
  assert.ok(Math.abs(view.zoom - 904 / 1440) < 1e-9, `zoom ${view.zoom}`)
  assert.equal(view.y, 48)
})
