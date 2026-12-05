// When the panel could not refresh, the headline says how long and the footer agrees: the footer then tells when the list was last read,
// not when the newest design changed. One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
// A design that changed a moment ago, so the footer can only get "6m ago" from the time of the last read.
const panel = () => (loaded ??= loadHome(Window, { designs: [{ ...design('landing', 'Landing page'), updatedAt: Date.now() }], focused: 'w1' }))
const footer = (home: Home) => home.$('.updated')!
const headline = (home: Home) => home.$('.headline')!.textContent!.replace(/\s+/g, ' ').trim()

test('read just now: the footer says the newest design changed just now', async () => {
  const home = await panel()
  assert.equal(footer(home).textContent!.trim(), 'Updated just now')
  assert.ok(!footer(home).classList.contains('warn'))
})

test('stale for less than a minute: the headline says so in plain words, and the footer says just now, in warning ink', async () => {
  const home = await panel()
  home.state.failing = ['dc.home']
  await home.changed()
  assert.equal(headline(home), '1 design, not refreshed for under a minute')
  assert.equal(footer(home).textContent!.trim(), 'Updated just now')
  assert.ok(footer(home).classList.contains('warn'))
})

test('stale for minutes: the headline and the footer give the same time', async () => {
  const home = await panel()
  const real = Date.now
  const later = real() + 6 * 60_000
  Date.now = () => later
  try {
    await home.changed()
    assert.equal(headline(home), '1 design, not refreshed for 6m')
    assert.equal(footer(home).textContent!.trim(), 'Updated 6m ago', 'the footer is when the list was read, not when the design changed (that was "just now")')
    assert.ok(footer(home).classList.contains('warn'))
  } finally {
    Date.now = real
  }
})

test('read again: the footer goes back to when the newest design changed', async () => {
  const home = await panel()
  home.state.failing = []
  await home.changed()
  assert.ok(!/not refreshed/.test(headline(home)))
  assert.ok(!footer(home).classList.contains('warn'))
  assert.equal(footer(home).textContent!.trim(), 'Updated just now')
})
