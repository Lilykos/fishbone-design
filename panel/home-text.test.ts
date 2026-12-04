// The panel's small pure pieces: relative times, how long an agent has been at it, and the reason lines.
import { assert, test } from 'orca/testing'
import { ago, elapsed } from './home-dom.ts'
import { needsLine, workingLine } from './home-lines.ts'
import type { DrawingProgress } from '../shared/protocol.ts'
import { stateOf } from './test-home.ts'

const NOW = new Date('2026-12-03T12:00:00Z').getTime()
const MIN = 60_000

test('ago: just now, minutes, hours, yesterday, days, then the date', () => {
  assert.equal(ago(NOW - 20_000, NOW), 'just now')
  assert.equal(ago(NOW - 12 * MIN, NOW), '12m ago')
  assert.equal(ago(NOW - 2 * 60 * MIN, NOW), '2h ago')
  assert.equal(ago(NOW - 26 * 60 * MIN, NOW), 'Yesterday')
  assert.equal(ago(NOW - 3 * 24 * 60 * MIN, NOW), '3 days ago')
  assert.equal(ago(NOW - 9 * 24 * 60 * MIN, NOW), 'Nov 24')
  assert.match(ago(NOW - 400 * 24 * 60 * MIN, NOW), /2025/)
  assert.equal(ago(NOW + 5 * MIN, NOW), 'just now', 'a clock a little ahead never reads as the future')
})

test('elapsed: just started under a minute, else minutes', () => {
  assert.equal(elapsed(null, NOW), 'just started')
  assert.equal(elapsed(NOW - 30_000, NOW), 'just started')
  assert.equal(elapsed(NOW - 90_000, NOW), '1m')
  assert.equal(elapsed(NOW - 12 * MIN, NOW), '12m')
})

test('needsLine: what the agent did, then what is waiting to be sent', () => {
  assert.deepEqual(needsLine(stateOf({ resolved: 2 })), { dot: 'done', text: '2 comments resolved' })
  assert.deepEqual(needsLine(stateOf({ resolved: 1 })), { dot: 'done', text: '1 comment resolved' })
  assert.deepEqual(needsLine(stateOf({ unsent: 3 })), { dot: 'pin', text: '3 comments not sent yet' })
  assert.deepEqual(needsLine(stateOf({ changedArtboards: ['a'] })), { dot: 'done', text: '1 artboard changed' })
  assert.deepEqual(needsLine(stateOf({ changedArtboards: ['a', 'b'], isNew: true })), { dot: 'done', text: 'New design' })
  assert.deepEqual(needsLine(stateOf({ resolved: 2, unsent: 1 })), { dot: 'done', text: '2 comments resolved, 1 comment not sent yet' })
  assert.deepEqual(needsLine(stateOf({ unfinished: { done: 2, total: 5 }, isNew: true, changedArtboards: ['a'] })), { dot: 'done', text: 'Not finished · 2 of 5 drawn' })
})

test('workingLine: drawing, revising, or just working', () => {
  const base: DrawingProgress = { slug: 's', title: 'S', mode: 'creating', artboards: [], position: 3, total: 4, comments: null }
  assert.equal(workingLine('s', base).text, 'Drawing artboard 3 of 4')
  assert.equal(workingLine('s', { ...base, mode: 'revising', comments: { done: 1, total: 3 } }).text, 'Revising: 1 of 3 comments done')
  assert.equal(workingLine('s', { ...base, mode: 'revising' }).text, 'Revising')
  assert.equal(workingLine('other', base).text, 'Working')
  assert.equal(workingLine('s', null).text, 'Working')
})
