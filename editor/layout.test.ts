import { assert, test } from 'orca/testing'
import { COLUMN_GAP, LABEL_MIN_CHARS, LABEL_MIN_CHARS_TAGGED, fitLabel, fitView, fitBoardLabel, groupHeadings, keepCenter, nextLabelPx, keepCentered, labelRoom, labelSpaceFor, layoutBoards, maxRowWidth, bounds, settleLayout, rowLabelCap, revealRect, worldRange, overlaps, type BoardSize } from './layout.ts'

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

test('keepCentered re-centres content that was centred, and keeps a deliberate pan', () => {
  const content = { x: 0, y: 0, width: 4000, height: 2000 }
  const before = { width: 900, height: 700 }
  const centred = { x: (900 - 400) / 2, y: (700 - 200) / 2, zoom: 0.1 }
  const next = keepCentered(centred, content, before, { width: 1200, height: 700 })
  assert.equal(next.x + 200, 600)
  const panned = { x: 10, y: 40, zoom: 0.1 }
  assert.deepEqual(keepCentered(panned, content, before, { width: 1200, height: 700 }), keepCenter(panned, before, { width: 1200, height: 700 }))
  const big = keepCentered({ x: 100, y: 50, zoom: 1 }, content, { width: 1400, height: 900 }, { width: 1100, height: 900 })
  assert.deepEqual(big, keepCenter({ x: 100, y: 50, zoom: 1 }, { width: 1400, height: 900 }, { width: 1100, height: 900 }))
})

test('fitBoardLabel: text, then only the number, then nothing', () => {
  const parts = { title: 'Onboarding step 3', size: '390 × 844' }
  assert.equal(fitBoardLabel(parts, 200, mono, '3').mode, 'text')
  assert.equal(fitBoardLabel(parts, 70, mono, '3').mode, 'text') // 'Onboardi…' is the 8-character floor
  assert.deepEqual(fitBoardLabel(parts, 40, mono, '3'), { mode: 'number' })
  assert.deepEqual(fitBoardLabel(parts, 5, mono, '3'), { mode: 'hidden' })
})

test('D5: a board with a Changed tag keeps its name, cut with an ellipsis, before it falls back to the number', () => {
  const parts = { title: 'Desktop, pricing variant', size: '1280 × 1100' }
  // 70 px: the tag took the rest of the label. The usual floor (8 characters) no longer fits, so the number would show.
  assert.deepEqual(fitBoardLabel(parts, 50, mono, '2', LABEL_MIN_CHARS), { mode: 'number' })
  const tagged = fitBoardLabel(parts, 50, mono, '2', LABEL_MIN_CHARS_TAGGED)
  assert.equal(tagged.mode, 'text')
  assert.ok(tagged.mode === 'text' && tagged.title.endsWith('…') && tagged.title.length >= 4 && !tagged.size, 'a few characters and an ellipsis')
  // Only when even those few characters do not fit is it the number.
  assert.deepEqual(fitBoardLabel(parts, 20, mono, '2', LABEL_MIN_CHARS_TAGGED), { mode: 'number' })
  // A short name stays whole.
  assert.deepEqual(fitBoardLabel({ title: 'Mobile', size: '390' }, 60, mono, '4', LABEL_MIN_CHARS_TAGGED), { mode: 'text', title: 'Mobile', size: false })
})

test('at the fit zoom of 12 boards (8 phones), no two adjacent labels overlap', () => {
  const input: BoardSize[] = [...boards(8, 390, 'Phones', 'p'), ...boards(4, 1280, 'Desktops', 'd')].map((b) => ({ ...b, title: undefined } as BoardSize))
  const space = 40
  const placed = layoutBoards(input, undefined, space)
  const content = { x: 0, y: 0, width: Math.max(...placed.map((p) => p.x + p.width)), height: Math.max(...placed.map((p) => p.y + p.height)) }
  const fit = fitView(content, 1200, 800).zoom
  // Half the fit zoom: the settled label space must still clear the row above.
  const settled = settleLayout(input, 1200, 800)
  const halfFit = fitView(bounds(layoutBoards(input, settled.maxRow, 32))!, 1200, 800).zoom / 2
  assert.ok(settled.labelSpace * halfFit >= 23, `${settled.labelSpace} at ${halfFit}`)
  for (const zoom of [fit, fit / 2]) for (const rect of placed) {
    const next = nextLabelPx(placed, rect.id, zoom)
    const shown = fitBoardLabel({ title: `Onboarding step ${rect.id}`, size: '390 × 844' }, labelRoom(rect.width * zoom, next) - 8, mono, '3')
    const width = shown.mode === 'text' ? mono(shown.title) + (shown.size ? 8 + mono('390 × 844') : 0) : shown.mode === 'number' ? mono('3') : 0
    // Label width plus its padding ends before the next label starts.
    if (next !== undefined) assert.ok(width + 8 <= next + 8, `${rect.id}: ${width} px label, ${next} px to the next`)
  }
})

test('group headings sit on the leftmost board of the first row and count dragged boards', () => {
  const input: BoardSize[] = [...boards(3, 390, 'Phones', 'p'), { id: 'pin', width: 390, height: 900, group: 'Phones', x: 9000, y: 9000 }]
  const placed = layoutBoards(input, undefined, 40)
  const heads = groupHeadings(input, placed, 40)
  assert.deepEqual(heads.map((h) => [h.group, h.count, h.x]), [['Phones', 4, 0]])
})

test('heading room is reserved only above rows that start a group', () => {
  const input = boards(8, 1440, 'Identity')
  const placed = layoutBoards(input, 4600, 40)
  const ys = [...new Set(placed.map((p) => p.y))].sort((a, b) => a - b)
  assert.equal(ys[0], 80)
  // The wrapped row only has labels: 40, not 80, above it.
  assert.equal(ys[1]! - ys[0]! - 900 - 160, 40)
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
  assert.equal(gapOf(roomy, layoutBoards(input, 4600, 300)) - gapOf(tight, layoutBoards(input, 4600, 32)), 268)  // the wrapped row only has labels above it; its heading is on the first row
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

test('revealRect leaves a visible rect alone and pans by the least amount otherwise', () => {
  const view = { x: 0, y: 0, zoom: 1 }
  assert.deepEqual(revealRect(view, { x: 100, y: 100, width: 50, height: 20 }, 800, 600), view)
  // Below the fold: scrolled just far enough to leave a 48 px margin under it.
  assert.deepEqual(revealRect(view, { x: 100, y: 700, width: 50, height: 20 }, 800, 600), { x: 0, y: -168, zoom: 1 })
  // Left of the view: brought to the margin.
  assert.deepEqual(revealRect({ x: -300, y: 0, zoom: 1 }, { x: 100, y: 100, width: 50, height: 20 }, 800, 600), { x: -52, y: 0, zoom: 1 })
})

test('settleLayout wraps by the viewport once, whatever the zoom', () => {
  const input = boards(12, 1320, 'G')
  const a = settleLayout(input, 1200, 800)
  assert.deepEqual(a, settleLayout(input, 1200, 800))
  assert.ok(a.labelSpace >= 32)
})

test('rowLabelCap takes the poorest form in a row and drops the size when any board lacks room', () => {
  assert.deepEqual(rowLabelCap([{ mode: 'text', title: 'A', size: true }, { mode: 'number' }]), { mode: 'number', size: true })
  assert.deepEqual(rowLabelCap([{ mode: 'text', title: 'A', size: true }, { mode: 'text', title: 'B', size: false }]), { mode: 'text', size: false })
  assert.deepEqual(rowLabelCap([{ mode: 'number' }, { mode: 'hidden' }]), { mode: 'hidden', size: true })
})

test('worldRange is the part of the world the viewport shows, grown by whole viewports', () => {
  // Panned 100 px right and 50 down at 50 %: the viewport shows the world from (-200, -100).
  assert.deepEqual(worldRange({ x: 100, y: 50, zoom: 0.5 }, 1000, 600, 0), { x: -200, y: -100, width: 2000, height: 1200 })
  assert.deepEqual(worldRange({ x: 0, y: 0, zoom: 1 }, 1000, 600, 1), { x: -1000, y: -600, width: 3000, height: 1800 })
  assert.equal(worldRange({ x: 0, y: 0, zoom: 1 }, 0, 600), null)
})

test('overlaps is false for rects that only touch', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 }
  assert.ok(overlaps(a, { x: 99, y: 99, width: 10, height: 10 }))
  assert.ok(!overlaps(a, { x: 100, y: 0, width: 10, height: 10 }))
  assert.ok(!overlaps(a, { x: 0, y: -20, width: 10, height: 20 }))
})
