// The headline: one pill that answers "what's going on", then muted follow-on facts. The pill is the accent, the facts are
// muted, a problem in them is warning ink, and at ~220 px the pill truncates rather than break in two.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { installDom } from '../editor/test-dom.ts'
import { css } from './home-css.ts'
import { headlineFor, markWrapped, needsReview, paintHeadline } from './home-headline.ts'
import { calm, design, loadHome, stateOf, statusFor } from './test-home.ts'

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0)
const MIN = 60_000
const quiet = [design('a', 'A'), design('b', 'B'), design('c', 'C')]
const claude = (state: 'idle' | 'done' | 'working' | 'none', since: number | null = null) =>
  state === 'none' ? { state, agent: null, name: '', terminalId: null, since: null } : { state, agent: 'claude', name: 'Claude', terminalId: 't1', since }

test('idle: the number of designs, then what the agent did last', () => {
  assert.deepEqual(headlineFor({ status: statusFor('w1', quiet, { agent: claude('done', NOW - 12 * MIN) }), designs: quiet, now: NOW }), { pill: '3 designs', rest: 'Claude finished 12m ago' })
  assert.deepEqual(headlineFor({ status: statusFor('w1', quiet, { agent: claude('idle') }), designs: quiet, now: NOW }), { pill: '3 designs', rest: 'Claude idle' })
  assert.deepEqual(headlineFor({ status: statusFor('w1', quiet, { agent: claude('none') }), designs: quiet, now: NOW }), { pill: '3 designs', rest: 'no agent running' })
  assert.deepEqual(headlineFor({ status: statusFor('w1', [quiet[0]!]), designs: [quiet[0]!], now: NOW })!.pill, '1 design')
})

test('a review leads, with the comments to send after it; comments to send alone lead when nothing is to review', () => {
  const reviewing = [design('a', 'A', 0, stateOf({ resolved: 2 })), design('b', 'B', 1, stateOf({ unsent: 1 })), design('c', 'C', 0, stateOf({ changedArtboards: ['x'] }))]
  assert.deepEqual(headlineFor({ status: statusFor('w1', reviewing), designs: reviewing, now: NOW }), { pill: '2 designs waiting for your review', rest: '1 comment to send' })
  const sending = [design('b', 'B', 3, stateOf({ unsent: 3 })), design('c', 'C')]
  assert.deepEqual(headlineFor({ status: statusFor('w1', sending, { agent: claude('idle') }), designs: sending, now: NOW }), { pill: '3 comments to send', rest: 'Claude idle' })
  assert.equal(needsReview(reviewing[1]!), false, 'comments waiting to be sent are not a review')
  assert.equal(needsReview({ ...reviewing[0]!, state: calm() }), false)
})

test('working: what the agent is doing, then how many designs are ready', () => {
  const busy = [design('a', 'A', 0, stateOf({}, true)), design('b', 'B'), design('c', 'C')]
  const drawing = { slug: 'a', title: 'A', mode: 'creating' as const, artboards: [], position: 2, total: 5, comments: null }
  const banner = { kind: 'drawing' as const, tone: 'live' as const, text: '', short: '', slug: 'a', round: null }
  assert.deepEqual(headlineFor({ status: statusFor('w1', busy, { agent: claude('working', NOW), drawing, banner }), designs: busy, now: NOW }), { pill: 'Claude is drawing, 2 of 5', rest: '2 designs ready' })
  const revising = { ...drawing, mode: 'revising' as const, comments: { done: 1, total: 4 } }
  assert.equal(headlineFor({ status: statusFor('w1', busy, { agent: claude('working', NOW), drawing: revising, banner: { ...banner, kind: 'revising' } }), designs: busy, now: NOW })!.pill, 'Claude is revising, 1 of 4 comments')
  assert.equal(headlineFor({ status: statusFor('w1', busy, { agent: claude('working', NOW) }), designs: busy, now: NOW })!.pill, 'Claude is working')
})

test('a stale list says how long, in warning ink; and there is no headline before there is a design', () => {
  const stale = headlineFor({ status: statusFor('w1', quiet), designs: quiet, staleSince: NOW - 12 * MIN, now: NOW })
  assert.deepEqual(stale, { pill: '3 designs', rest: 'not refreshed for 12m', warn: true })
  assert.equal(headlineFor({ status: statusFor('w1', []), designs: [], now: NOW }), null)
  assert.equal(headlineFor({ status: null, designs: quiet, now: NOW }), null)
})

test('under a minute stale never says "not refreshed for just now"', () => {
  for (const gap of [0, 5_000, 59_000]) {
    const stale = headlineFor({ status: statusFor('w1', quiet), designs: quiet, staleSince: NOW - gap, now: NOW })
    assert.deepEqual(stale, { pill: '3 designs', rest: 'not refreshed for under a minute', warn: true })
  }
  assert.equal(headlineFor({ status: statusFor('w1', quiet), designs: quiet, staleSince: NOW - MIN, now: NOW })!.rest, 'not refreshed for 1m', 'from a minute on it is a number')
})

test('the comma that joins the pill to its facts is hidden when the facts wrap below, so it never sits alone at a line end', async () => {
  const dom = installDom(Window, { width: 220, height: 400 })
  const doc = dom.document
  // happy-dom has no layout: the facts sit on a second line (offsetTop 18) exactly when the test says so.
  let wrapped = false
  Object.defineProperty(dom.win.HTMLElement.prototype, 'offsetTop', { configurable: true, get(this: HTMLElement) { return wrapped && this.classList.contains('hl-rest') ? 18 : 0 } })
  const host = doc.createElement('div') as unknown as HTMLElement
  host.className = 'headline'
  doc.body.append(host as never)
  paintHeadline(host, { pill: '1 comment to send', rest: 'no agent running' })
  assert.equal(host.querySelector('.hl-sep')!.textContent, ',', 'the comma is its own piece, inside the pill\'s no-wrap lead')
  assert.equal(host.querySelector('.hl-sep')!.parentElement!.className, 'hl-lead')
  assert.equal(host.classList.contains('wrapped'), false, 'on one line the comma shows')
  wrapped = true
  markWrapped(host)
  assert.equal(host.classList.contains('wrapped'), true, 'the facts wrapped: the comma is hidden')
  assert.match(css, /\.headline\.wrapped \.hl-sep \{ visibility: hidden/)
  assert.ok(!/\.headline\.wrapped \.hl-sep \{[^}]*display: none/.test(css), 'it keeps its room, so hiding it cannot change where the line breaks')
  wrapped = false
  markWrapped(host)
  assert.equal(host.classList.contains('wrapped'), false, 'and it comes back when the panel is wide again')
})

test('the pill is the accent and never breaks in two: it truncates and the facts wrap below', async () => {
  assert.match(css, /\.hl-pill \{[^}]*background: var\(--fb-accent\); color: var\(--fb-accent-fg\)/)
  assert.match(css, /\.hl-pill \{[^}]*text-overflow: ellipsis/)
  assert.match(css, /\.hl-lead \{[^}]*white-space: nowrap/)
  assert.match(css, /\.headline \{[^}]*flex-wrap: wrap/)
  assert.match(css, /\.hl-rest\.warn \{ color: var\(--fb-warning-ink\)/)
  const home = await loadHome(Window, { designs: [design('a', 'A', 0, stateOf({ resolved: 1 }))], focused: 'w1' })
  const pill = home.$('.headline .hl-pill')!
  assert.equal(pill.title, '1 design waiting for your review', 'the whole sentence is in the tooltip when it is cut')
  assert.equal(home.$('.headline')!.getAttribute('aria-live'), 'polite')
})

test('a workspace with no designs hides the headline, and the same headline paints again when it comes back', () => {
  const dom = installDom(Window, { width: 400, height: 400 })
  const host = dom.document.createElement('div') as unknown as HTMLElement
  host.className = 'headline'
  dom.document.body.append(host as never)
  const same = { pill: '3 designs', rest: 'Claude idle' }
  paintHeadline(host, same)
  assert.equal(host.hidden, false)
  paintHeadline(host, null)
  assert.equal(host.hidden, true)
  assert.equal(host.textContent, '', 'hidden, its children are gone')
  paintHeadline(host, same)
  assert.equal(host.hidden, false, 'the headline is shown again')
  assert.equal(host.querySelector('.hl-pill')!.textContent, '3 designs', 'and its pill is there, not an empty line')
  assert.equal(host.querySelector('.hl-rest')!.textContent, 'Claude idle')
})
