import { assert, test } from 'orca/testing'
import { buildPreviewSrcdoc, buildSrcdoc, PREVIEW_CSP, RUNTIME_SOURCE } from './runtime.ts'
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

test('a preview has the policy first, the runtime nowhere, and no scrolling', () => {
  const page = '<!doctype html><html><head><title>Cart</title></head><body><p>Total 4</p></body></html>'
  const preview = buildPreviewSrcdoc(page)
  assert.ok(preview.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy" content="' + PREVIEW_CSP + '">'))
  assert.ok(preview.includes('html,body{overflow:hidden!important}'))
  assert.ok(!preview.includes(RUNTIME_SOURCE.slice(0, 40)), 'the runtime does not run in a preview')
  assert.ok(preview.includes('<p>Total 4</p>'))
  assert.equal(buildPreviewSrcdoc('<p>Bare</p>').startsWith('<meta http-equiv="Content-Security-Policy"'), true, 'a page with no head gets the policy first')
})

test('a preview allows no script and no network, and a design page keeps its own scripts out of reach', () => {
  const directives = new Map(PREVIEW_CSP.split(';').map((d) => { const [name, ...values] = d.trim().split(' '); return [name!, values] as const; }))
  assert.deepEqual(directives.get('default-src'), ["'none'"])
  assert.equal(directives.has('script-src'), false, 'no script source is allowed')
  assert.deepEqual(directives.get('connect-src'), ["'none'"])
  const withScript = buildPreviewSrcdoc('<html><head></head><body><script>document.write(1)</script></body></html>')
  assert.equal(withScript.split('<script').length - 1, 1, 'only the page\'s own script is there, and the policy stops it')
  // The design's own policy is unchanged: the canvas still allows its runtime.
  assert.ok(buildSrcdoc('<html><head></head></html>').includes("script-src 'unsafe-inline' 'unsafe-eval'"))
})

// S2: the policy and the runtime come before every byte of the agent's page, wherever (or whether) it has a <head>.
// Only whitespace, a doctype and complete comments may stay in front, so a doctype still gives standards mode.
const CSP_META = '<meta http-equiv="Content-Security-Policy"'
const policyFirst = (doc: string, page: string) => {
  const at = doc.indexOf(CSP_META)
  assert.ok(at >= 0, 'the policy is there')
  const before = doc.slice(0, at)
  assert.match(before, /^\s*(?:<!--(?!-?>)[\s\S]*?--!?>\s*)*(?:<!doctype[^>]*>)?$/i, `only a doctype or comments before the policy: ${JSON.stringify(before)}`)
  assert.ok(doc.endsWith(page.slice(before.length)), 'the page follows, unchanged')
}

test('S2: a script before <head> comes after the policy and the runtime', () => {
  const page = '<script>globalThis.beforePolicy=true</script><html><head><title>A</title></head><body></body></html>'
  for (const doc of [buildSrcdoc(page), buildPreviewSrcdoc(page)]) policyFirst(doc, page)
  const doc = buildSrcdoc(page)
  assert.ok(doc.indexOf(RUNTIME_SOURCE.slice(0, 40)) < doc.indexOf('beforePolicy'), 'the runtime runs before the page')
})

test('S2: a <head> inside a comment, a script or an attribute does not take the policy', () => {
  for (const page of [
    '<!doctype html><!-- <head> --><img src="https://example.com/x.png"><html><head></head></html>',
    '<!doctype html><script>var s = "<head>"</script><html><head></head></html>',
    '<!doctype html><div title="<head>"><img src="https://example.com/x.png"></div>',
    '<!doctype html><html><head data-x="<head>"><link rel="stylesheet" href="https://example.com/a.css"></head></html>',
  ]) {
    policyFirst(buildSrcdoc(page), page)
    policyFirst(buildPreviewSrcdoc(page), page)
  }
})

test('S2: a doctype and comments in front keep their place, and a comment that closes early is not skipped', () => {
  const page = '<!-- made by an agent -->\n<!DOCTYPE html>\n<html lang="fr"><head><title>A</title></head><body><p>x</p></body></html>'
  const doc = buildSrcdoc(page)
  assert.ok(doc.startsWith('<!-- made by an agent -->\n<!DOCTYPE html>' + CSP_META), 'standards mode stays: the doctype is still first')
  policyFirst(doc, page)
  // `<!-->` and `<!--->` end a comment at once in HTML, so the script after them is markup the policy must come before.
  for (const page of ['<!--><script>evil()</script>-->', '<!---><script>evil()</script>-->', '<!-- x --!><script>evil()</script>-->']) {
    const doc = buildSrcdoc(page)
    policyFirst(doc, page)
    assert.ok(doc.indexOf(CSP_META) < doc.indexOf('evil'), page)
  }
})

test('S2: malformed or empty pages still get the policy first', () => {
  for (const page of ['', '<p>Bare</p>', '</head><script>x()</script>', '<head', '<!doctype html', '<html><head><head><script>x()</script>', '﻿<!doctype html><p>x</p>', '<!-- never closed <script>x()</script>']) {
    policyFirst(buildSrcdoc(page), page)
    policyFirst(buildPreviewSrcdoc(page), page)
  }
})
