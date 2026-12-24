import { assert, test } from 'orca/testing'
import en from '../editor/locales/en.ts'
import type { Comment } from './design.ts'
import {
  bannerFor,
  DONE_WINDOW_MS,
  groupRounds,
  parseRequestName,
  progressOf,
  stateOf,
  summarizeAgents,
  type AgentSummary,
  type DesignState,
  type DrawingProgress,
} from './inbox.ts'

const say = (key: string, values?: Record<string, string>) => ((en as Record<string, string>)[key] ?? key).replace(/\{\{(\w+)\}\}/g, (m, n: string) => values?.[n] ?? m)
const NOW = 1_800_000_000_000

const row = (state: string, extra: Partial<{ agent: string | null; terminalId: string | null; stateStartedAt: number }> = {}) => ({ terminalId: 't1', agent: 'claude', state, stateStartedAt: NOW - 1000, ...extra })

test('agent states: working, needs an answer (blocked or waiting), done for a while, then idle', () => {
  assert.equal(summarizeAgents([], NOW).state, 'none')
  assert.equal(summarizeAgents([row('working')], NOW).state, 'working')
  assert.equal(summarizeAgents([row('blocked')], NOW).state, 'needs-answer')
  assert.equal(summarizeAgents([row('waiting')], NOW).state, 'needs-answer')
  assert.equal(summarizeAgents([row('done')], NOW).state, 'done')
  assert.equal(summarizeAgents([row('done', { stateStartedAt: NOW - DONE_WINDOW_MS - 1 })], NOW).state, 'idle')
  assert.equal(summarizeAgents([row('done')], NOW).name, 'Claude')
})

test('with several agents the most urgent speaks, and shells do not count', () => {
  const rows = [row('done', { terminalId: 'a' }), row('working', { terminalId: 'b', agent: 'codex' }), row('blocked', { terminalId: 'c', agent: null })]
  const summary = summarizeAgents(rows, NOW)
  assert.equal(summary.state, 'working')
  assert.equal(summary.name, 'Codex')
  assert.equal(summary.terminalId, 'b')
  assert.equal(summarizeAgents([row('working', { agent: null })], NOW).state, 'none')
})

const boards = (...states: ('done' | 'placeholder')[]) => states.map((s, i) => ({ id: `b${i + 1}`, title: `Board ${i + 1}`, width: 1440, height: null, placeholder: s === 'placeholder', changed: s === 'done' }))

test('creating: the first placeholder is in progress, later ones pending ("artboard 3 of 4")', () => {
  const progress = progressOf('onboarding', 'Onboarding flow', boards('done', 'done', 'placeholder', 'placeholder'))
  assert.equal(progress.mode, 'creating')
  assert.deepEqual(progress.artboards.map((b) => b.state), ['done', 'done', 'active', 'pending'])
  assert.equal(progress.position, 3)
  assert.equal(progress.total, 4)
})

test('revising: boards written this run are done, none is in progress', () => {
  const progress = progressOf('p', 'Pricing', [
    { id: 'a', title: 'A', width: 1440, height: null, placeholder: false, changed: true },
    { id: 'b', title: 'B', width: 1440, height: null, placeholder: false, changed: false },
  ])
  assert.equal(progress.mode, 'revising')
  assert.deepEqual(progress.artboards.map((b) => b.state), ['done', 'pending'])
  assert.equal(progress.position, 1)
})

const reasons = (over: Partial<DesignState['reasons']> = {}): DesignState['reasons'] => ({ unsent: 0, resolved: 0, changedArtboards: [], isNew: false, ...over })
const design = (slug: string, title: string, over: Partial<DesignState['reasons']> = {}, updatedAt = 1, working = false) => ({
  slug,
  title,
  updatedAt,
  state: { state: stateOf(reasons(over), working), reasons: reasons(over), lastOpenedAt: null } as DesignState,
})

test('a design needs you for resolved comments, changed artboards or unsent comments; working wins', () => {
  assert.equal(stateOf(reasons(), false), 'all')
  assert.equal(stateOf(reasons({ resolved: 1 }), false), 'needs-you')
  assert.equal(stateOf(reasons({ changedArtboards: ['a'] }), false), 'needs-you')
  assert.equal(stateOf(reasons({ unsent: 2 }), false), 'needs-you')
  assert.equal(stateOf(reasons({ unsent: 2 }), true), 'working')
})

const agent = (state: AgentSummary['state'], name = 'Claude'): AgentSummary => ({ state, agent: name.toLowerCase(), name: state === 'none' ? '' : name, terminalId: 't', since: null })

test('banner when nothing is happening is the facts line', () => {
  const designs = [design('a', 'A', { unsent: 2 }), design('b', 'B', { unsent: 1 }), design('c', 'C'), design('d', 'D')]
  const banner = bannerFor({ agent: agent('idle'), drawing: null, designs }, say)
  assert.equal(banner.text, '4 designs · 3 to send · Claude idle')
  assert.equal(banner.kind, 'facts')
  assert.equal(banner.tone, 'neutral')
  assert.equal(banner.short, 'Design · 3 to send')
  assert.equal(bannerFor({ agent: agent('none'), drawing: null, designs: [design('a', 'A')] }, say).text, '1 design · No agent running')
  assert.equal(bannerFor({ agent: agent('none'), drawing: null, designs: [] }, say).text, 'No designs yet · No agent running')
  assert.equal(bannerFor({ agent: agent('done'), drawing: null, designs: [design('a', 'A')] }, say).text, '1 design · Claude finished')
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, designs: [design('a', 'A')] }, say).short, 'Design')
})

test('each artboard keeps its page size, so the checklist can draw its preview', () => {
  const progress = progressOf('p', 'Pricing', [
    { id: 'a', title: 'Desktop', width: 1440, height: 900, placeholder: false, changed: true },
    { id: 'b', title: 'Phone', width: 390, height: null, placeholder: false, changed: false },
  ])
  assert.deepEqual(progress.artboards.map((b) => [b.width, b.height]), [[1440, 900], [390, null]])
})

test('banner while the agent draws names the design and the artboard', () => {
  const drawing: DrawingProgress = progressOf('onboarding', 'Onboarding flow', boards('done', 'done', 'placeholder', 'placeholder'))
  const banner = bannerFor({ agent: agent('working'), drawing, designs: [] }, say)
  assert.equal(banner.text, 'Claude is drawing Onboarding flow · 3 of 4')
  assert.equal(banner.short, 'Design · Claude drawing 3/4')
  assert.equal(banner.tone, 'live')
  assert.equal(banner.slug, 'onboarding')
  assert.equal(bannerFor({ agent: agent('working'), drawing: null, designs: [] }, say).text, 'Claude is working')
})

test('banner while the agent revises, with and without boards changed yet', () => {
  const none = progressOf('p', 'Pricing page', [{ id: 'a', title: 'A', width: 1440, height: null, placeholder: false, changed: false }])
  assert.equal(bannerFor({ agent: agent('working'), drawing: none, designs: [] }, say).text, 'Claude is revising Pricing page')
  const some = progressOf('p', 'Pricing page', [{ id: 'a', title: 'A', width: 1440, height: null, placeholder: false, changed: true }, { id: 'b', title: 'B', width: 1440, height: null, placeholder: false, changed: false }])
  assert.equal(bannerFor({ agent: agent('working'), drawing: some, designs: [] }, say).text, 'Claude is revising Pricing page · 1 of 2 changed')
})

test('banner when the agent needs an answer', () => {
  const banner = bannerFor({ agent: agent('needs-answer'), drawing: null, designs: [] }, say)
  assert.equal(banner.text, 'Claude needs an answer')
  assert.equal(banner.tone, 'needs')
  assert.equal(banner.kind, 'needs-answer')
})

test('banner says what the agent did that needs you, honestly', () => {
  const both = design('pricing', 'Pricing page', { resolved: 2, changedArtboards: ['a'] })
  const b = bannerFor({ agent: agent('done'), drawing: null, designs: [both, design('x', 'X')] }, say)
  assert.equal(b.text, 'Claude revised Pricing page and resolved 2 of your comments.')
  assert.equal(b.kind, 'review')
  assert.equal(b.slug, 'pricing')
  assert.equal(b.short, 'Design · 1 to review')
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, designs: [design('p', 'Pricing page', { resolved: 3 })] }, say).text, 'Claude resolved 3 of your comments on Pricing page.')
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, designs: [design('p', 'Pricing page', { changedArtboards: ['a'] })] }, say).text, 'Claude revised Pricing page.')
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, designs: [design('p', 'Onboarding flow', { changedArtboards: ['a'], isNew: true })] }, say).text, 'Claude drew Onboarding flow.')
  const many = bannerFor({ agent: agent('idle'), drawing: null, designs: [both, design('o', 'Other', { changedArtboards: ['a'] }, 5)] }, say)
  assert.equal(many.text, 'Claude changed 2 designs since you last looked.')
  assert.equal(many.slug, null)
})

test('unsent comments alone are a fact, not news from the agent', () => {
  const banner = bannerFor({ agent: agent('idle'), drawing: null, designs: [design('a', 'A', { unsent: 3 })] }, say)
  assert.equal(banner.kind, 'facts')
})

const comment = (number: number, over: Partial<Comment> = {}): Comment => ({
  id: `c-${String(number).padStart(4, 'a')}`,
  number,
  body: `note ${number}`,
  anchor: { artboardId: 'a', path: 'body', tag: 'div', text: '', html: '', rect: { x: 0, y: 0, width: 1, height: 1 } },
  status: 'pending',
  createdAt: 1000 * number,
  ...over,
})
const request = (stamp: string, kind = 'comments') => parseRequestName(`${stamp}-${kind}.md`)!

test('request file names carry their time (UTC) and kind', () => {
  assert.equal(parseRequestName('20260102-030405-comments.md')!.at, Date.UTC(2026, 0, 2, 3, 4, 5))
  assert.equal(parseRequestName('20260102-030405-apply-tweaks-2.md')!.kind, 'apply-tweaks')
  assert.equal(parseRequestName('20260102-030405-variants.md')!.kind, 'variants')
  assert.equal(parseRequestName('20260102-030405-build-3.md')!.kind, 'build')
  assert.equal(parseRequestName('notes.md'), null)
  assert.equal(parseRequestName('.gitignore'), null)
})

test('comments group into rounds by the request that carried them', () => {
  const r1 = request('20260102-100000')
  const r2 = request('20260102-120000')
  const fix = request('20260102-110000', 'fix')
  const at = (r: { at: number }, plus: number) => r.at + plus
  const comments = [
    comment(1, { status: 'resolved', sentAt: at(r1, 300), resolvedAt: at(r1, 60_000), resolution: 'Made it bigger' }),
    comment(2, { status: 'sent', sentAt: at(r1, 300) }),
    comment(3, { status: 'sent', sentAt: at(r2, 800) }),
    comment(4),
  ]
  const { notSent, rounds } = groupRounds(comments, [r2, fix, r1])
  assert.deepEqual(notSent.map((c) => c.number), [4])
  assert.deepEqual(rounds.map((r) => [r.n, r.comments.map((c) => c.number), r.sentAt, r.request]), [
    [1, [1, 2], r1.at, r1.file],
    [2, [3], r2.at, r2.file],
  ])
  assert.equal(rounds[0]!.comments[0]!.resolution, 'Made it bigger')
})

test('a comment marked sent in the same second its request was written still belongs to it', () => {
  const r = request('20260102-100000')
  const { rounds } = groupRounds([comment(1, { status: 'sent', sentAt: r.at + 400 })], [r])
  assert.equal(rounds[0]!.request, r.file)
})

test('without request files, comments sent close together are one round', () => {
  const { rounds, notSent } = groupRounds(
    [comment(1, { status: 'sent', sentAt: 1_000_000 }), comment(2, { status: 'sent', sentAt: 1_020_000 }), comment(3, { status: 'resolved', sentAt: 9_000_000, resolvedAt: 9_100_000 })],
    [],
  )
  assert.equal(notSent.length, 0)
  assert.deepEqual(rounds.map((r) => [r.n, r.comments.map((c) => c.number), r.request]), [[1, [1, 2], null], [2, [3], null]])
})

test('no comments, no rounds', () => {
  assert.deepEqual(groupRounds([], []), { notSent: [], rounds: [] })
})

test('the review banner names the design the agent last worked on, not the newest one in Needs you', () => {
  const designs = [design('travel', 'Travel blog', { isNew: true, changedArtboards: ['a'] }, 900), design('ember', 'Ember', { resolved: 2 }, 100)]
  const done = (focus: string | null) => bannerFor({ agent: agent('done'), drawing: null, focus, designs }, say)
  assert.equal(done('ember').text, 'Claude resolved 2 of your comments on Ember.')
  assert.equal(done('ember').slug, 'ember')
  assert.equal(done('travel').text, 'Claude drew Travel blog.')
  assert.equal(done(null).text, 'Claude changed 2 designs since you last looked.', 'with no focus the old rule holds')
  assert.equal(done('gone').text, 'Claude changed 2 designs since you last looked.', 'a focus that no longer needs the person is ignored')
  assert.equal(done('ember').short, 'Design · 2 to review')
})

test('the banner uses the right verb for the focused design', () => {
  const say1 = (over: Partial<DesignState['reasons']>) => bannerFor({ agent: agent('idle'), drawing: null, focus: 'x', designs: [design('x', 'X', over, 5), design('y', 'Y', { resolved: 1 }, 9)] }, say).text
  assert.equal(say1({ changedArtboards: ['a'] }), 'Claude revised X.')
  assert.equal(say1({ changedArtboards: ['a'], resolved: 1 }), 'Claude revised X and resolved 1 of your comments.')
  assert.equal(say1({ resolved: 3 }), 'Claude resolved 3 of your comments on X.')
})

test('a design left half drawn is in Needs you, and the banner says the agent was stopped while drawing it', () => {
  const half = { unfinished: { done: 2, total: 5 } }
  assert.equal(stateOf(reasons(half), false), 'needs-you')
  assert.equal(stateOf(reasons(half), true), 'working')
  const designs = [design('travel', 'Travel blog', { changedArtboards: ['a'] }, 900), design('savor', 'Savor — Recipe Studio', { ...half, isNew: true, changedArtboards: ['a'] }, 100)]
  const banner = bannerFor({ agent: agent('done', 'Codex'), drawing: null, focus: 'savor', designs }, say)
  assert.equal(banner.text, 'Codex was stopped while drawing Savor — Recipe Studio.')
  assert.equal(banner.kind, 'review')
  assert.equal(banner.slug, 'savor')
})

test('an old half-drawn design is not what the banner talks about when the agent worked on another', () => {
  const designs = [design('old', 'Old', { unfinished: { done: 1, total: 3 }, changedArtboards: ['a'] }, 900), design('new', 'New', { resolved: 1 }, 100)]
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, focus: 'new', designs }, say).text, 'Claude resolved 1 of your comments on New.')
  assert.equal(bannerFor({ agent: agent('idle'), drawing: null, focus: null, designs }, say).text, 'Claude resolved 1 of your comments on New.')
})

test('T07: a reopened comment is under not sent yet, and once sent again under the round it was sent in last', () => {
  const comment = (n: number, extra: Partial<Comment>): Comment => ({ id: `c-000${n}`, number: n, body: 'b', status: 'sent', createdAt: 1, anchor: { artboardId: 'a', path: 'p', tag: 'p', text: '', html: '', rect: { x: 0, y: 0, width: 1, height: 1 } }, ...extra })
  const at = (h: number) => Date.UTC(2026, 0, 2, h, 0, 0)
  const requests = [parseRequestName('20260102-010000-comments.md')!, parseRequestName('20260102-030000-comments.md')!]
  const thread = [{ by: 'agent' as const, text: 'did it', at: at(2) }]
  const reopened = comment(1, { status: 'pending', thread })
  const other = comment(2, { sentAt: at(1) })
  const before = groupRounds([reopened, other], requests)
  assert.deepEqual(before.notSent.map((c) => c.number), [1])
  assert.deepEqual(before.rounds.map((r) => r.comments.map((c) => c.number)), [[2]])
  const sentAgain = groupRounds([{ ...reopened, status: 'sent', sentAt: at(3) }, other], requests)
  assert.deepEqual(sentAgain.rounds.map((r) => r.comments.map((c) => c.number)), [[2], [1]], 'the second round holds it, the first does not')
})

test('T12: while an agent builds, the banner says building and names the design', () => {
  const say = (key: string, values: Record<string, string> = {}) => `${key}:${JSON.stringify(values)}`
  const agent = { state: 'working' as const, agent: 'claude', name: 'Claude', terminalId: 't1', since: 0 }
  const designs = [{ slug: 'a', title: 'Pricing', state: { state: 'all' as const, reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null }, updatedAt: 1 }]
  const banner = bannerFor({ agent, drawing: null, designs, building: { slug: 'a' } } as never, say as never)
  assert.equal(banner.kind, 'building')
  assert.equal(banner.text, 'bannerBuilding:{"agent":"Claude","design":"Pricing"}')
  assert.equal(banner.slug, null)
  assert.equal(bannerFor({ agent, drawing: null, designs } as never, say as never).kind, 'working')
})
