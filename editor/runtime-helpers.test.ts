import { assert, test } from 'orca/testing'
import { RUNTIME_SOURCE } from './runtime.ts'
import { FAN_OUT_PINS_SRC, JOIN_TEXTS_SRC, PIN_POSITION_SRC } from './runtime-helpers.ts'

// The helpers run inside the artboard iframe as plain JS source; test that exact source.
const joinTexts = new Function(`${JOIN_TEXTS_SRC}; return joinTexts;`)() as (texts: string[]) => string
const pinPosition = new Function(`${PIN_POSITION_SRC}; return pinPosition;`)() as (
  rect: { x: number; y: number; width: number; height: number }, pageWidth: number, scale: number
) => { x: number; y: number }

test('joinTexts separates the pieces of a card with a middle dot', () => {
  assert.equal(
    joinTexts(['An Ordinary Wonder', ' A COLLECTION', 'IRIS BELL', '\n An Ordinary Wonder ', 'Iris Bell', '  ']),
    'An Ordinary Wonder · A COLLECTION · IRIS BELL · An Ordinary Wonder · Iris Bell'
  )
})

test('joinTexts cuts at 200 characters', () => {
  assert.equal(joinTexts(['x'.repeat(150), 'y'.repeat(150)]).length, 200)
})

test('pinPosition puts a 20 px pin just outside the top-right corner at any zoom', () => {
  const scale = 4 // zoom 0.25: one screen px is four page px
  const p = pinPosition({ x: 100, y: 300, width: 200, height: 50 }, 1440, scale)
  // Pin centre sits half a pin (10 screen px) right of and above the corner.
  assert.deepEqual(p, { x: 300 + 10 * scale, y: 300 - 10 * scale })
})

test('pinPosition stays inside the page', () => {
  const scale = 4
  const p = pinPosition({ x: 1300, y: 0, width: 140, height: 20 }, 1440, scale)
  assert.equal(p.x, 1440 - 10 * scale)
  assert.equal(p.y, 10 * scale)
})

test('pinPosition puts the pin inside the top-right corner of an element as wide as the page', () => {
  const scale = 4
  const p = pinPosition({ x: 0, y: 200, width: 1440, height: 60 }, 1440, scale)
  assert.deepEqual(p, { x: 1440 - 10 * scale, y: 200 + 10 * scale })
})

test('fanOutPins moves colliding pins right, 3 to a row, and leaves distinct ones alone', () => {
  const fanOut = new Function(`${FAN_OUT_PINS_SRC}; return fanOutPins;`)() as (
    spots: { x: number; y: number }[], scale: number, pageWidth: number
  ) => { x: number; y: number }[]
  const out = fanOut([{ x: 100, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 50 }, { x: 400, y: 50 }], 2, 1000)
  assert.deepEqual(out[0], { x: 100, y: 50 })
  assert.deepEqual(out[1], { x: 100 + 28, y: 50 })
  assert.deepEqual(out[2], { x: 100 + 56, y: 50 })
  assert.deepEqual(out[3], { x: 100, y: 50 + 28 })
  assert.deepEqual(out[4], { x: 400, y: 50 })
})

test('fanOutPins wraps to a new row instead of passing the page width', () => {
  const fanOut = new Function(`${FAN_OUT_PINS_SRC}; return fanOutPins;`)() as (
    spots: { x: number; y: number }[], scale: number, pageWidth: number
  ) => { x: number; y: number }[]
  // Room for 2 columns only: centre must stay <= 200 - 10
  const out = fanOut([{ x: 170, y: 50 }, { x: 170, y: 50 }, { x: 170, y: 50 }], 1, 200)
  assert.deepEqual(out[1], { x: 184, y: 50 })
  assert.deepEqual(out[2], { x: 170, y: 64 })
})

test('a tweak chip on the page names the tweak, not the CSS property it sets', () => {
  assert.match(RUNTIME_SOURCE, /tag\.textContent = \(tweakLabels\[tweakShown\] \|\| tweakShown\)/)
  assert.ok(!/props\.join/.test(RUNTIME_SOURCE))
})

test('the tweak highlight is an outline only: no fill over the element', () => {
  const rule = /\.tw\{position[^}]*\}/.exec(RUNTIME_SOURCE)![0]
  assert.ok(/background:transparent/.test(rule), rule)
})
