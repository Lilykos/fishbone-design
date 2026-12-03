import { assert, test } from 'orca/testing'
import { sendIntentSlug } from './handoff.ts'

const NOW = 1_000_000

test('a fresh send note names the design to send', () => {
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'send', at: NOW - 5_000 }, NOW), 'pricing')
})

test('a note 30 seconds old or more is stale', () => {
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'send', at: NOW - 29_999 }, NOW), 'pricing')
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'send', at: NOW - 30_000 }, NOW), null)
})

test('anything else is ignored: no time, a time in the future, another intent, no slug, not an object', () => {
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'send' }, NOW), null)
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'send', at: NOW + 60_000 }, NOW), null)
  assert.equal(sendIntentSlug({ slug: 'pricing', intent: 'review', at: NOW }, NOW), null)
  assert.equal(sendIntentSlug({ slug: '', intent: 'send', at: NOW }, NOW), null)
  assert.equal(sendIntentSlug('pricing', NOW), null)
  assert.equal(sendIntentSlug(null, NOW), null)
})
