import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { initCanvas } from './store.ts'
import { MIN_REFRESH_MS, nextRefreshDelay } from './inbox.ts'
import { resetWorkspaceCache } from './workspace.ts'
import '../shared/protocol.ts'

const ctx = (id: string) => ({ workspaceId: id, branch: 'main', displayName: 'x', terminals: [] })
const agentRow = (state: string, since = Date.now() - 1000) => ({ terminalId: 't1', title: 'Claude', agent: 'claude', state, stateStartedAt: since, sessionId: 's1', task: null })
const event = (state: 'working' | 'blocked' | 'waiting' | 'done', ws = 'w1') => ({ workspaceId: ws, workspaceListId: ws, paneKey: 'p1', state, receivedAt: Date.now(), terminalId: 't1' })

interface Boot {
  settings?: Record<string, unknown>
  storage?: Record<string, unknown>
  agents?: unknown[]
  focused?: string
}

async function boot(root: string, options: Boot = {}) {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces({ w1: root }),
      // The agent's terminal is in the focused workspace, so a request typed into it goes straight there.
      'workspace.readContext': { ...ctx(options.focused ?? 'w1'), terminals: [{ id: 't1' }] },
      'agents.list': { agents: options.agents ?? [] },
      'notifications.show': { shown: true },
      'statusBar.update': {},
      'terminal.sendText': { accepted: true },
    },
    settings: options.settings as never,
    storage: options.storage as never,
  })
  const worker = await mountWorker(main, { host })
  return { host, worker }
}

/** A design the agent has just drawn: one folder, boards[i] true when its page is written, false when it is still the placeholder. */
function drawDesign(root: string, slug: string, title: string, boards: boolean[], comments?: unknown) {
  const dir = path.join(root, 'fishbone-design', slug)
  mkdirSync(dir, { recursive: true })
  const artboards = boards.map((_, i) => ({ id: `b${i + 1}`, title: `Board ${i + 1}`, file: `b${i + 1}.html`, width: 390, height: 844 }))
  writeFileSync(path.join(dir, 'design.json'), JSON.stringify({ version: 1, title, kind: 'prototype', artboards }))
  boards.forEach((written, i) =>
    writeFileSync(path.join(dir, `b${i + 1}.html`), written ? `<html><body><main data-dc-id="m">Board ${i + 1}</main></body></html>` : '<html><body><main data-dc-id="placeholder">x</main></body></html>'),
  )
  if (comments) writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(comments))
}

const comment = (number: number, over: Record<string, unknown> = {}) => ({
  id: `c-${String(number).padStart(4, 'a')}`,
  number,
  body: `note ${number}`,
  anchor: { artboardId: 'b1', path: 'body', tag: 'div', text: '', html: '', rect: { x: 0, y: 0, width: 1, height: 1 } },
  status: 'pending',
  createdAt: Date.now() - 50_000,
  ...over,
})
const file = (...comments: unknown[]) => ({ version: 1, nextNumber: comments.length + 1, comments })

/** Storage the way the worker keeps it: the workspace was first seen a minute ago. */
const seenAMinuteAgo = { 'inbox:w1': { baseline: Date.now() - 60_000, designs: {} } }

test('dc.status with no agent says the facts', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { worker } = await boot(root)
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.agent.state, 'none')
  assert.equal(status.drawing, null)
  assert.deepEqual(status.counts, { designs: 1, toSend: 0, needsYou: 0, working: 0 })
  assert.equal(status.banner.text, '1 design · No agent running')
  await worker.deactivate()
})

test('dc.status reports the agent: idle, needs an answer, and working', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const old = new Date(Date.now() - 3_600_000)
  for (const name of ['a.html', 'design.json', 'style.css', 'assets/p.png']) utimesSync(path.join(root, 'fishbone-design/minimal', name), old, old)
  const { host, worker } = await boot(root, { agents: [agentRow('done', Date.now() - 3_600_000)] })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, '1 design · Claude idle')
  host.respond('agents.list', { agents: [agentRow('waiting')] })
  const asking = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(asking.agent.state, 'needs-answer')
  assert.equal(asking.banner.text, 'Claude needs an answer')
  host.respond('agents.list', { agents: [agentRow('working')] })
  const working = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(working.agent.state, 'working')
  assert.equal(working.banner.text, 'Claude is working')
  await worker.deactivate()
})

test('while the agent draws, the design and its artboards are reported: done, in progress, pending', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, true, false, false])
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.slug, 'onboarding')
  assert.equal(status.drawing?.mode, 'creating')
  assert.deepEqual(status.drawing?.artboards.map((b) => b.state), ['done', 'done', 'active', 'pending'])
  assert.equal(status.banner.text, 'Claude is drawing Onboarding flow · 3 of 4')
  assert.equal(status.banner.short, 'Design · Claude drawing 3/4')
  assert.equal(status.counts.working, 1)
  const home = await worker.request('dc.home', {})
  assert.equal(home.designs[0]!.state.state, 'working')
  await worker.deactivate()
})

test('#91: each artboard of the drawing has its own version, which moves only when its page is written', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, true, true, false])
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const versions = async () => (await worker.request('dc.status', { ws: 'w1' })).drawing!.artboards.map((b) => b.version)
  const first = await versions()
  assert.ok(first.every((version) => typeof version === 'string' && version.length > 0))
  // Another file of the design changes: no page's version moves.
  writeFileSync(path.join(root, 'fishbone-design/onboarding/notes.txt'), 'x')
  writeFileSync(path.join(root, 'fishbone-design/onboarding/comments.json'), JSON.stringify({ version: 1, comments: [] }))
  assert.deepEqual(await versions(), first)
  // One page is written again: its version moves, the others' do not.
  const later = new Date(Date.now() + 5_000)
  writeFileSync(path.join(root, 'fishbone-design/onboarding/b2.html'), '<html><body><main data-dc-id="m">Board two, drawn again</main></body></html>')
  utimesSync(path.join(root, 'fishbone-design/onboarding/b2.html'), later, later)
  const after = await versions()
  assert.deepEqual(after.map((version, at) => version === first[at]), [true, false, true, true])
  // A stylesheet the pages link is written: every preview looks different, so every version moves.
  writeFileSync(path.join(root, 'fishbone-design/onboarding/style.css'), 'main { color: red }')
  const restyled = await versions()
  assert.ok(restyled.every((version, at) => version !== after[at]), 'a stylesheet change moves every page version')
  await worker.deactivate()
})

test('a design with every page written and the agent working on it is being revised', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true])
  const old = new Date(Date.now() - 3_600_000)
  utimesSync(path.join(root, 'fishbone-design/pricing/b2.html'), old, old)
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.mode, 'revising')
  assert.deepEqual(status.drawing?.artboards.map((b) => b.state), ['done', 'pending'])
  assert.equal(status.banner.text, 'Claude is revising Pricing page · 1 of 2 changed')
  await worker.deactivate()
})

test('a design the agent drew since the workspace was first seen needs you; opening it clears that', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true], file(comment(1, { status: 'resolved', sentAt: Date.now() - 40_000, resolvedAt: Date.now() - 5_000, resolution: 'Bigger' }), comment(2)))
  const { worker } = await boot(root, { storage: seenAMinuteAgo })
  const before = await worker.request('dc.designState', { ws: 'w1', slug: 'pricing' })
  assert.equal(before.state, 'needs-you')
  assert.deepEqual(before.reasons, { unsent: 1, resolved: 1, changedArtboards: ['b1', 'b2'], isNew: true })
  assert.equal(before.lastOpenedAt, null)

  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.counts.needsYou, 1)
  assert.equal(status.counts.toSend, 1)
  assert.equal(status.banner.text, 'The agent revised Pricing page and resolved 1 of your comments.')

  const opened = await worker.request('dc.opened', { ws: 'w1', slug: 'pricing' })
  assert.deepEqual(opened, before)
  const after = await worker.request('dc.designState', { ws: 'w1', slug: 'pricing' })
  assert.deepEqual(after.reasons, { unsent: 1, resolved: 0, changedArtboards: [], isNew: false })
  // The unsent comment still keeps it in Needs you.
  assert.equal(after.state, 'needs-you')
  assert.ok(after.lastOpenedAt !== null)
  // The canvas can keep its Changed tags with the time it had when it opened.
  const since = await worker.request('dc.designState', { ws: 'w1', slug: 'pricing', since: Date.now() - 60_000 })
  assert.deepEqual(since.reasons.changedArtboards, ['b1', 'b2'])
  assert.ok(worker.posts.some((p) => p.event === 'dc.state'))
  await worker.deactivate()
})

test('designs that were there when the workspace was first seen are all caught up', async () => {
  const root = makeRoot(['minimal', 'sample-alternatives'])
  await initCanvas(root)
  const { worker } = await boot(root)
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d) => d.state.state), ['all', 'all'])
  assert.deepEqual(home.workspaces[0]!.status.counts, { designs: 2, toSend: 0, needsYou: 0, working: 0 })
  // First sight is remembered, so a design made afterwards is news.
  drawDesign(root, 'later', 'Later', [true])
  const again = await worker.request('dc.home', {})
  assert.equal(again.designs.find((d) => d.slug === 'later')!.state.state, 'needs-you')
  await worker.deactivate()
})

test('unsent comments alone put a design in Needs you without changed artboards', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  writeFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), JSON.stringify(file(comment(1), comment(2))))
  const { worker } = await boot(root)
  const state = await worker.request('dc.designState', { ws: 'w1', slug: 'minimal' })
  assert.equal(state.state, 'needs-you')
  assert.deepEqual(state.reasons, { unsent: 2, resolved: 0, changedArtboards: [], isNew: false })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, '1 design · 2 to send · No agent running')
  await worker.deactivate()
})

test('the person\'s own move is not a change by the agent', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { worker } = await boot(root, { storage: seenAMinuteAgo })
  assert.deepEqual((await worker.request('dc.designState', { ws: 'w1', slug: 'minimal' })).reasons.changedArtboards, ['a'])
  await worker.request('dc.opened', { ws: 'w1', slug: 'minimal' })
  const page = await worker.request('dc.artboard', { ws: 'w1', slug: 'minimal', artboardId: 'a', offset: 0 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  await worker.request('dc.moveElement', { ws: 'w1', slug: 'minimal', artboardId: 'a', dcId: 'p', style: { translate: '4px 4px' }, expected: page.source })
  assert.deepEqual((await worker.request('dc.designState', { ws: 'w1', slug: 'minimal' })).reasons.changedArtboards, [])
  // The agent writing the page afterwards is.
  await new Promise((resolve) => setTimeout(resolve, 20))
  writeFileSync(path.join(root, 'fishbone-design/minimal/a.html'), '<html><body><main data-dc-id="main">New</main></body></html>')
  assert.deepEqual((await worker.request('dc.designState', { ws: 'w1', slug: 'minimal' })).reasons.changedArtboards, ['a'])
  await worker.deactivate()
})

test('dc.rounds groups comments by the requests in .requests/', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const dir = path.join(root, 'fishbone-design/minimal')
  const stamp = (at: number) => new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const first = Date.UTC(2026, 0, 2, 10, 0, 0)
  const second = Date.UTC(2026, 0, 2, 12, 0, 0)
  mkdirSync(path.join(dir, '.requests'))
  writeFileSync(path.join(dir, '.requests', `${stamp(first)}-comments.md`), 'x')
  writeFileSync(path.join(dir, '.requests', `${stamp(first + 60_000)}-tweaks.md`), 'x')
  writeFileSync(path.join(dir, '.requests', `${stamp(second)}-comments.md`), 'x')
  writeFileSync(path.join(dir, '.requests', '.gitignore'), '*\n')
  writeFileSync(
    path.join(dir, 'comments.json'),
    JSON.stringify(
      file(
        comment(1, { status: 'resolved', sentAt: first + 200, resolvedAt: first + 90_000, resolution: 'Made the title larger' }),
        comment(2, { status: 'sent', sentAt: first + 250 }),
        comment(3, { status: 'sent', sentAt: second + 300 }),
        comment(4),
      ),
    ),
  )
  const { worker } = await boot(root)
  const { notSent, rounds } = await worker.request('dc.rounds', { ws: 'w1', slug: 'minimal' })
  assert.deepEqual(notSent.map((c) => c.number), [4])
  assert.deepEqual(rounds.map((r) => [r.n, r.sentAt, r.comments.map((c) => c.number)]), [[1, first, [1, 2]], [2, second, [3]]])
  assert.equal(rounds[0]!.comments[0]!.resolution, 'Made the title larger')
  await worker.deactivate()
})

test('dc.rounds for a design with no requests or comments is empty', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { worker } = await boot(root)
  assert.deepEqual(await worker.request('dc.rounds', { ws: 'w1', slug: 'minimal' }), { notSent: [], rounds: [] })
  await worker.deactivate()
})

test('an agent event pushes dc.status to the panels, once per change', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { host, worker } = await boot(root, { agents: [agentRow('working')] })
  await worker.emit('agent.status.changed', event('working'))
  const pushed = () => worker.posts.filter((p) => p.event === 'dc.status')
  assert.equal(pushed().length, 1)
  assert.equal((pushed()[0]!.payload as any).status.agent.state, 'working')
  await worker.emit('agent.status.changed', event('working'))
  assert.equal(pushed().length, 1)
  host.respond('agents.list', { agents: [agentRow('waiting')] })
  await worker.emit('agent.status.changed', event('waiting'))
  assert.equal(pushed().length, 2)
  assert.equal((pushed()[1]!.payload as any).status.banner.text, 'Claude needs an answer')
  await worker.deactivate()
})

test('events from workspaces that do not use the canvas are ignored', async () => {
  const { worker } = await boot(makeRoot([]), { agents: [agentRow('working')] })
  await worker.emit('agent.status.changed', event('working'))
  assert.equal(worker.posts.filter((p) => p.event === 'dc.status').length, 0)
  await worker.deactivate()
})

test('the status bar item shows the short form for the focused workspace', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, true, false, false])
  const { host, worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  await worker.emit('workspace.changed', { context: ctx('w1') })
  const last = (host.callsOf('statusBar.update') as any[]).at(-1)
  assert.equal(last.text, 'Design · Claude drawing 3/4')
  assert.equal(last.tooltip, 'Claude is drawing Onboarding flow · 3 of 4')
  assert.equal(last.tone, 'neutral')
  assert.equal(last.visible, true)
  await worker.deactivate()
})

async function finishedWithReview(settings?: Record<string, unknown>) {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true], file(comment(1, { status: 'resolved', sentAt: Date.now() - 40_000, resolvedAt: Date.now() - 5_000 })))
  const old = new Date(Date.now() - 3_600_000)
  const opened = { ...seenAMinuteAgo['inbox:w1'], designs: { pricing: { openedAt: Date.now() - 30_000 } } }
  const { host, worker } = await boot(root, { agents: [agentRow('working')], storage: { 'inbox:w1': opened }, settings })
  utimesSync(path.join(root, 'fishbone-design/pricing/b2.html'), old, old)
  await worker.emit('agent.status.changed', event('working'))
  host.respond('agents.list', { agents: [agentRow('done')] })
  await worker.emit('agent.status.changed', event('done'))
  return { host, worker }
}

test('when the agent finishes with something to review, a notification says what it did', async () => {
  const { host, worker } = await finishedWithReview()
  const shown = host.callsOf('notifications.show') as any[]
  assert.equal(shown.length, 1)
  assert.match(shown[0].title, /^fishbone Design/)
  assert.equal(shown[0].body, 'Claude revised Pricing page and resolved 1 of your comments.')
  await worker.deactivate()
})

test('"Notify when the agent finishes" off keeps it quiet', async () => {
  const { host, worker } = await finishedWithReview({ notifyWhenFinished: false })
  assert.equal(host.callsOf('notifications.show').length, 0)
  await worker.deactivate()
})

test('a notification when the agent needs an answer, unless that setting is off', async () => {
  for (const [settings, expected] of [[undefined, 1], [{ notifyWhenNeedsAnswer: false }, 0]] as const) {
    const root = makeRoot(['minimal'])
    await initCanvas(root)
    const { host, worker } = await boot(root, { agents: [agentRow('working')], settings })
    await worker.emit('agent.status.changed', event('working'))
    host.respond('agents.list', { agents: [agentRow('blocked')] })
    await worker.emit('agent.status.changed', event('blocked'))
    const shown = host.callsOf('notifications.show') as any[]
    assert.equal(shown.length, expected)
    if (expected) assert.equal(shown[0].body, 'Claude needs an answer')
    await worker.deactivate()
  }
})

test('a finished agent with nothing to review does not notify', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { host, worker } = await boot(root, { agents: [agentRow('working')] })
  await worker.emit('agent.status.changed', event('working'))
  host.respond('agents.list', { agents: [agentRow('done')] })
  await worker.emit('agent.status.changed', event('done'))
  assert.equal(host.callsOf('notifications.show').length, 0)
  await worker.deactivate()
})

test('with no agent running, the banner names the agent the canvas recorded for the design', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true], file(comment(1, { status: 'resolved', sentAt: Date.now() - 40_000, resolvedAt: Date.now() - 5_000 })))
  writeFileSync(path.join(root, 'fishbone-design/canvas.design.json'), JSON.stringify({ version: 1, agents: { pricing: 'claude:sess-1' } }))
  const { worker } = await boot(root, { storage: seenAMinuteAgo })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude revised Pricing page and resolved 1 of your comments.')
  await worker.deactivate()
})

const stampOf = (at: number) => new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
const until = async (check: () => boolean, ms = 8_000) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
}
const age = (root: string, slug: string, ...names: string[]) => {
  const old = new Date(Date.now() - 3_600_000)
  for (const name of names) utimesSync(path.join(root, 'fishbone-design', slug, name), old, old)
}

test('an agent event refreshes by workspaceListId, and uses workspaceId only when it is absent', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  // Focus is elsewhere, so the current-workspace refresh Orca gives a new subscriber doesn't ask about w1.
  const { host, worker } = await boot(root, { agents: [agentRow('working')], focused: 'elsewhere' })
  const asked = () => (host.callsOf('agents.list') as any[]).map((c) => c.workspaceId)
  const before = asked().length
  await worker.emit('agent.status.changed', { ...event('working'), workspaceId: 'some-other-form' })
  assert.deepEqual(asked().slice(before), ['w1'])
  assert.equal(worker.posts.filter((p) => p.event === 'dc.status').length, 1)
  const { workspaceListId: _gone, ...onlyId } = event('working')
  await worker.emit('agent.status.changed', { ...onlyId, state: 'waiting' })
  assert.equal((host.callsOf('agents.list') as any[]).at(-1).workspaceId, 'w1')
  await worker.deactivate()
})

test('one finish makes one status push and one notification', async () => {
  const { host, worker } = await finishedWithReview()
  assert.equal(host.callsOf('notifications.show').length, 1)
  assert.equal(worker.posts.filter((p) => p.event === 'dc.status').length, 2)
  await worker.deactivate()
})

test('a design the agent is drawing is Working in opened() and designState(), not Needs you', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, false, false], file(comment(1)))
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const state = await worker.request('dc.designState', { ws: 'w1', slug: 'onboarding' })
  assert.equal(state.state, 'working')
  assert.equal(state.reasons.unsent, 1)
  assert.equal((await worker.request('dc.opened', { ws: 'w1', slug: 'onboarding' })).state, 'working')
  await worker.deactivate()
})

test('the status carries every design\'s state, for re-sorting without dc.home', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  writeFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), JSON.stringify(file(comment(1))))
  const { worker } = await boot(root)
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.deepEqual(status.designs.map((d) => [d.slug, d.state.state]), [['minimal', 'needs-you']])
  assert.equal(status.designs[0]!.state.reasons.unsent, 1)
  await worker.deactivate()
})

test('the person\'s own writes to design.json do not make a design "being revised"', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true])
  age(root, 'pricing', 'design.json', 'b1.html', 'b2.html')
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).drawing, null)
  await worker.request('dc.moveArtboard', { ws: 'w1', slug: 'pricing', artboardId: 'b1', position: { x: 10, y: 10 } })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).drawing, null)
  await worker.request('dc.rename', { ws: 'w1', slug: 'pricing', title: 'Pricing' })
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing, null)
  assert.equal(status.banner.text, 'Claude is working')
  // The agent writing a page afterwards is.
  await new Promise((r) => setTimeout(r, 20))
  writeFileSync(path.join(root, 'fishbone-design/pricing/b2.html'), '<html><body><main data-dc-id="m">New</main></body></html>')
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).drawing?.mode, 'revising')
  await worker.deactivate()
})

test('a comment the person resolves is not counted as resolved by the agent', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing', [true], file(comment(1, { status: 'sent', sentAt: Date.now() - 30_000 }), comment(2, { status: 'sent', sentAt: Date.now() - 30_000 })))
  const { worker } = await boot(root, { storage: { 'inbox:w1': { baseline: Date.now() - 60_000, designs: { pricing: { openedAt: Date.now() - 60_000 } } } } })
  await worker.request('dc.comment.update', { ws: 'w1', slug: 'pricing', id: 'c-aaa1', status: 'resolved' })
  await worker.request('dc.comment.update', { ws: 'w1', slug: 'pricing', id: 'c-aaa2', status: 'sent' })
  assert.equal((await worker.request('dc.designState', { ws: 'w1', slug: 'pricing' })).reasons.resolved, 0)
  await worker.deactivate()
})

test('revising reports how many of the current round\'s comments are resolved, and the banner carries the round', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const sentAt = Date.now() - 30_000
  drawDesign(root, 'pricing', 'Pricing page', [true, true], file(comment(1, { status: 'resolved', sentAt, resolvedAt: Date.now() - 5_000 }), comment(2, { status: 'sent', sentAt }), comment(3)))
  mkdirSync(path.join(root, 'fishbone-design/pricing/.requests'))
  writeFileSync(path.join(root, 'fishbone-design/pricing/.requests', `${stampOf(sentAt - 500)}-comments.md`), 'x')
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.mode, 'revising')
  assert.deepEqual(status.drawing?.comments, { done: 1, total: 2 })
  assert.equal(status.banner.round, 1)
  assert.equal(status.banner.slug, 'pricing')
  await worker.deactivate()
})

test('a banner about a design with no sent comments has no round, and creating has no comment progress', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, false])
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.drawing?.comments, null)
  assert.equal(status.banner.round, null)
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.round, null)
  await worker.deactivate()
})

test('file refreshes while the agent works are spaced by the minimum interval', () => {
  assert.equal(nextRefreshDelay(undefined, 1000), 0)
  assert.equal(nextRefreshDelay(1000, 1000 + MIN_REFRESH_MS + 1), 0)
  assert.equal(nextRefreshDelay(1000, 1200), MIN_REFRESH_MS - 200)
  assert.ok(MIN_REFRESH_MS >= 700 && MIN_REFRESH_MS <= 800)
})

test('while the agent draws, a page it writes moves the progress on without any agent event', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'onboarding', 'Onboarding flow', [true, false, false])
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  await worker.emit('agent.status.changed', event('working'))
  const positions = () => worker.posts.filter((p) => p.event === 'dc.status').map((p) => (p.payload as any).status.drawing?.position)
  assert.deepEqual(positions(), [2])
  await new Promise((r) => setTimeout(r, 700))
  writeFileSync(path.join(root, 'fishbone-design/onboarding/b2.html'), '<html><body><main data-dc-id="m">Two</main></body></html>')
  await until(() => positions().includes(3))
  assert.ok(positions().includes(3), `positions: ${positions()}`)
  await worker.deactivate()
})

test('dc.home does not ask for agents in workspaces without a canvas', async () => {
  const used = makeRoot(['minimal'])
  await initCanvas(used)
  const plain = makeRoot([])
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces({ w1: used, w2: plain }), 'agents.list': { agents: [] }, 'statusBar.update': {} } })
  const worker = await mountWorker(main, { host })
  const home = await worker.request('dc.home', {})
  assert.deepEqual((host.callsOf('agents.list') as any[]).map((c) => c.workspaceId), ['w1'])
  assert.equal(home.workspaces.find((w) => w.ws === 'w2')!.status.agent.state, 'none')
  await worker.deactivate()
})

test('a stopped, half-drawn design shows in Needs you as not finished, and the banner names it with the agent that was stopped', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'travel', 'Travel blog', [true, true], undefined)
  drawDesign(root, 'savor', 'Savor — Recipe Studio', [true, false, false])
  const agents = [agentRow('working', Date.now() - 20_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude is drawing Savor — Recipe Studio · 2 of 3')
  agents[0] = agentRow('done', Date.now() - 1000)
  const status = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(status.banner.text, 'Claude was stopped while drawing Savor — Recipe Studio.')
  assert.equal(status.banner.slug, 'savor')
  const savor = status.designs.find((design: any) => design.slug === 'savor')!
  assert.equal(savor.state.state, 'needs-you')
  assert.deepEqual(savor.state.reasons.unfinished, { done: 1, total: 3 })
  assert.equal(status.designs.find((design: any) => design.slug === 'travel')!.state.reasons.unfinished, undefined)
  await worker.deactivate()
})

test('after a request about one design, the banner names that design even when another changed more recently', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const resolved = file(comment(1, { status: 'resolved', sentAt: Date.now() - 40_000, resolvedAt: Date.now() - 5_000, resolution: 'Done' }))
  drawDesign(root, 'ember', 'Ember', [true], resolved)
  drawDesign(root, 'travel', 'Travel blog', [true, true])
  const future = new Date(Date.now() + 60_000)
  utimesSync(path.join(root, 'fishbone-design/travel/b1.html'), future, future)
  const { worker } = await boot(root, { agents: [agentRow('done', Date.now() - 1000)], storage: { ...seenAMinuteAgo, 'focus:w1': { slug: 'ember', at: Date.now() - 30_000 } } })
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude revised Ember and resolved 1 of your comments.')
  await worker.deactivate()
})

test('sending a request records the design as the one the agent works on', async () => {
  const root = makeRoot(['minimal'])
  await initCanvas(root)
  const { host, worker } = await boot(root, { agents: [agentRow('waiting')], storage: { 'focus:w1': { slug: 'old', at: 1 } } })
  await worker.request('dc.send', { ws: 'w1', slug: 'minimal', kind: 'comments', text: 'x' })
  assert.equal((host.data().storage['focus:w1'] as any).slug, 'minimal')
  await worker.deactivate()
})

test('a design the agent made in this run is "drawing" until the run ends, then "drew", even once every board exists', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'savor', 'Savor', [true, false, false])
  const agents = [agentRow('working', Date.now() - 20_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  const first = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(first.banner.kind, 'drawing')
  assert.equal(first.drawing!.mode, 'creating')
  drawDesign(root, 'savor', 'Savor', [true, true, true])
  const all = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(all.banner.kind, 'drawing', 'all boards exist, the agent is still on its first run')
  assert.equal(all.banner.text, 'Claude is drawing Savor · 3 of 3')
  assert.equal(all.drawing!.mode, 'creating')
  agents[0] = agentRow('done', Date.now() - 1000)
  const done = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(done.banner.text, 'Claude drew Savor.')
  await worker.deactivate()
})

test('a design that was there before the request is "revising", then "revised"', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'savor', 'Savor', [true, true])
  const agents = [agentRow('working', Date.now() - 20_000)]
  const opened = { 'inbox:w1': { baseline: Date.now() - 60_000, designs: { savor: { openedAt: Date.now() - 30_000 } } } }
  const { worker } = await boot(root, { agents, storage: opened })
  const running = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(running.banner.kind, 'revising')
  assert.equal(running.drawing!.mode, 'revising')
  agents[0] = agentRow('done', Date.now() - 1000)
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude revised Savor.')
  await worker.deactivate()
})

test('after a request about a design the agent drew earlier, it is revised, not drawn again', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'savor', 'Savor', [true, false])
  const agents = [agentRow('working', Date.now() - 20_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  await worker.request('dc.status', { ws: 'w1' })
  drawDesign(root, 'savor', 'Savor', [true, true])
  agents[0] = agentRow('done', Date.now() - 1000)
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude drew Savor.')
  const { dropCreated } = await import('./focus.ts')
  await dropCreated('w1', 'savor')
  agents[0] = agentRow('working', Date.now() - 5000)
  const again = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(again.banner.kind, 'revising')
  await worker.deactivate()
})

test('a new design asked of an agent that was already running is drawn, then "drew", even when every board lands between two looks', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const agents = [agentRow('done', Date.now() - 60_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'a tea shop' })
  agents[0] = agentRow('working', Date.now() - 2000)
  // The design and all its boards appear at once: no look ever saw a placeholder.
  drawDesign(root, 'tea', 'Tea shop', [true, true, true])
  const running = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(running.banner.kind, 'drawing')
  assert.equal(running.drawing!.mode, 'creating')
  assert.equal(running.banner.text, 'Claude is drawing Tea shop · 3 of 3')
  agents[0] = agentRow('done', Date.now() - 500)
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.text, 'Claude drew Tea shop.')
  await worker.deactivate()
})

test('a design that was there before a new brief is still revised, not drawn', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'savor', 'Savor', [true, true])
  const agents = [agentRow('done', Date.now() - 60_000)]
  const { worker } = await boot(root, { agents, storage: { 'inbox:w1': { baseline: Date.now() - 600_000, designs: { savor: { openedAt: Date.now() - 300_000 } } } } })
  await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'add a dark variant' })
  agents[0] = agentRow('working', Date.now() - 2000)
  drawDesign(root, 'savor', 'Savor', [true, true, true])
  const running = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(running.banner.kind, 'revising')
  await worker.deactivate()
})

test('a design made for a brief becomes an existing one once a request is about it', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const agents = [agentRow('working', Date.now() - 20_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  await worker.request('dc.send', { ws: 'w1', kind: 'new', text: 'a tea shop' })
  drawDesign(root, 'tea', 'Tea shop', [true, true])
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.kind, 'drawing')
  agents[0] = agentRow('done', Date.now() - 1000)
  await worker.request('dc.status', { ws: 'w1' })
  await worker.request('dc.send', { ws: 'w1', slug: 'tea', kind: 'comments', text: 'x' })
  agents[0] = agentRow('working', Date.now() - 500)
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).banner.kind, 'revising', 'the brief does not claim it again')
  await worker.deactivate()
})

test('a canvas opened on a new design while it is drawn sees no Changed tags, and the panel still says "Claude drew"', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  const agents = [agentRow('working', Date.now() - 20_000)]
  const { worker } = await boot(root, { agents, storage: seenAMinuteAgo })
  drawDesign(root, 'tea', 'Tea shop', [true, false, false])
  assert.equal((await worker.request('dc.status', { ws: 'w1' })).drawing!.mode, 'creating')
  // The canvas opened itself and reports each new version of the design it shows.
  const first = await worker.request('dc.opened', { ws: 'w1', slug: 'tea' })
  assert.equal(first.reasons.isNew, true)
  drawDesign(root, 'tea', 'Tea shop', [true, true, false])
  const second = await worker.request('dc.opened', { ws: 'w1', slug: 'tea' })
  assert.equal(second.reasons.isNew, true, 'still new on the later calls, so the canvas draws no tags')
  drawDesign(root, 'tea', 'Tea shop', [true, true, true])
  const third = await worker.request('dc.opened', { ws: 'w1', slug: 'tea' })
  assert.equal(third.reasons.isNew, true)
  agents[0] = agentRow('done', Date.now() - 1000)
  const done = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(done.banner.text, 'Claude drew Tea shop.')
  assert.equal(done.banner.kind, 'review')
  // The person looks at the finished design: it is theirs now.
  const looked = await worker.request('dc.opened', { ws: 'w1', slug: 'tea' })
  assert.equal(looked.reasons.isNew, true, 'what the canvas is told on opening is still "new"')
  const after = await worker.request('dc.status', { ws: 'w1' })
  assert.equal(after.designs[0]!.state.state, 'all')
  assert.notEqual(after.banner.kind, 'review')
  await worker.deactivate()
})

// ---- The status bar item follows the focused workspace and what exists ----
const bar = (host: { callsOf(method: string): unknown[] }) => (host.callsOf('statusBar.update') as any[]).filter((u) => u.text !== undefined)

test('the status bar item goes back to plain "Design" when focus moves to a workspace that does not use the canvas', async () => {
  const used = makeRoot([])
  await initCanvas(used)
  drawDesign(used, 'onboarding', 'Onboarding flow', [true, true, false, false])
  const plain = makeRoot([])
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      ...workspaces({ w1: used, w2: plain }),
      'workspace.readContext': ctx('w1'),
      'agents.list': { agents: [agentRow('working', Date.now() - 20_000)] },
      'notifications.show': { shown: true },
      'statusBar.update': {},
    },
    storage: seenAMinuteAgo as never,
  })
  const worker = await mountWorker(main, { host })
  await worker.emit('workspace.changed', { context: ctx('w1') })
  assert.equal(bar(host).at(-1).text, 'Design · Claude drawing 3/4')
  host.respond('workspace.readContext', ctx('w2'))
  await worker.emit('workspace.changed', { context: ctx('w2') })
  const last = bar(host).at(-1)
  assert.equal(last.text, 'Design')
  assert.equal(last.tooltip, 'Open fishbone Design')
  assert.equal(last.tone, 'neutral')
  await worker.deactivate()
})

test('an agent finishing in another workspace leaves the item alone; finishing in the focused one updates it', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  await initCanvas(a)
  await initCanvas(b)
  drawDesign(a, 'one', 'One', [true, true, false])
  drawDesign(b, 'two', 'Two', [true, true, false])
  resetWorkspaceCache()
  const host = mockHost({
    results: { ...workspaces({ w1: a, w2: b }), 'workspace.readContext': ctx('w1'), 'agents.list': { agents: [agentRow('working', Date.now() - 20_000)] }, 'notifications.show': { shown: true }, 'statusBar.update': {} },
    storage: { 'inbox:w1': { baseline: Date.now() - 60_000, designs: {} }, 'inbox:w2': { baseline: Date.now() - 60_000, designs: {} } } as never,
  })
  const worker = await mountWorker(main, { host })
  await worker.emit('workspace.changed', { context: ctx('w1') })
  assert.equal(bar(host).at(-1).text, 'Design · Claude drawing 3/3')
  const shown = bar(host).length
  host.respond('agents.list', { agents: [agentRow('done', Date.now() - 1000)] })
  await worker.emit('agent.status.changed', event('done', 'w2'))
  assert.equal(bar(host).length, shown, 'w2 is not the focused workspace')
  await worker.emit('agent.status.changed', event('done', 'w1'))
  assert.notEqual(bar(host).at(-1).text, 'Design · Claude drawing 3/3', 'the finished run is not shown as running')
  assert.equal(bar(host).length, shown + 1)
  await worker.deactivate()
})

test('a workspace that was removed is no longer counted in the status bar item', async () => {
  const used = makeRoot([])
  await initCanvas(used)
  drawDesign(used, 'onboarding', 'Onboarding flow', [true, true], file(comment(1)))
  resetWorkspaceCache()
  const host = mockHost({
    results: { ...workspaces({ w1: used }), 'workspace.readContext': ctx('w1'), 'agents.list': { agents: [] }, 'notifications.show': { shown: true }, 'statusBar.update': {} },
    storage: { 'inbox:w1': { baseline: Date.now() - 60_000, designs: { onboarding: { openedAt: Date.now() + 60_000 } } } } as never,
  })
  const worker = await mountWorker(main, { host })
  await worker.emit('workspace.changed', { context: ctx('w1') })
  assert.equal(bar(host).at(-1).text, 'Design · 1 to send')
  host.respond('workspace.list', { workspaces: [], truncated: false })
  await worker.emit('workspace.removed', { workspaceId: 'w1', workspaceListId: 'w1', kind: 'worktree', path: used })
  assert.equal(bar(host).at(-1).text, 'Design')
  assert.equal((await worker.request('dc.home', {})).workspaces.length, 0)
  await worker.deactivate()
})

// ---- Orca's list of workspaces ----
const listedPosts = (worker: { posts: readonly { event: string }[] }) => worker.posts.filter((p) => p.event === 'dc.workspaces').length

test('a workspace added or removed in Orca is pushed to the panel, so its picker lists the change', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  resetWorkspaceCache()
  const host = mockHost({
    results: { ...workspaces({ w1: a }), 'workspace.readContext': ctx('w1'), 'agents.list': { agents: [] }, 'notifications.show': { shown: true }, 'statusBar.update': {} },
    storage: seenAMinuteAgo as never,
  })
  const worker = await mountWorker(main, { host })
  await new Promise((resolve) => setTimeout(resolve, 20))
  host.respond('workspace.list', workspaces({ w1: a, w2: b })['workspace.list'])
  await worker.emit('workspace.created', { workspaceId: 'w2', workspaceListId: 'w2', kind: 'worktree', path: b, branch: 'main' })
  assert.equal(listedPosts(worker), 1)
  host.respond('workspace.list', workspaces({ w1: a })['workspace.list'])
  await worker.emit('workspace.removed', { workspaceId: 'w2', workspaceListId: 'w2', kind: 'worktree', path: b })
  assert.equal(listedPosts(worker), 2)
  await worker.deactivate()
})

test('a workspace Orca announces before its list has it is looked for again shortly', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  resetWorkspaceCache()
  const host = mockHost({
    results: { ...workspaces({ w1: a }), 'workspace.readContext': ctx('w1'), 'agents.list': { agents: [] }, 'notifications.show': { shown: true }, 'statusBar.update': {} },
    storage: seenAMinuteAgo as never,
  })
  const worker = await mountWorker(main, { host })
  await new Promise((resolve) => setTimeout(resolve, 20))
  await worker.emit('workspace.created', { workspaceId: 'w2', workspaceListId: 'w2', kind: 'worktree', path: b, branch: 'main' })
  assert.equal(listedPosts(worker), 0, 'the list is the same: nothing to say yet')
  host.respond('workspace.list', workspaces({ w1: a, w2: b })['workspace.list'])
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  assert.equal(listedPosts(worker), 1)
  await worker.deactivate()
})

// RR2-1: one design's unreadable comments.json or tweaks.json is that design's own error state, never a failure of
// the whole home list. The banner names the design while the agent works on it (and after, for review), so its
// round count must not need the file.
for (const [name, broken] of [['comments.json', '{"version":1,"nextNumber":'], ['tweaks.json', '{"version":']] as const) {
  for (const agent of ['working', 'done'] as const) {
    test(`RR2-1: a corrupt ${name} in the design the banner names (agent ${agent}) shows that design's error and lists the rest`, async () => {
      const root = makeRoot(['minimal'])
      await initCanvas(root)
      const old = new Date(Date.now() - 3_600_000)
      for (const file of ['a.html', 'design.json', 'style.css', 'assets/p.png']) utimesSync(path.join(root, 'fishbone-design/minimal', file), old, old)
      drawDesign(root, 'pricing', 'Pricing page', [true, true])
      writeFileSync(path.join(root, 'fishbone-design/pricing', name), broken)
      const { worker } = await boot(root, { agents: [agentRow(agent, Date.now() - 20_000)], storage: seenAMinuteAgo })
      try {
        const status = await worker.request('dc.status', { ws: 'w1' })
        assert.equal(status.banner.slug, 'pricing')
        assert.equal(status.banner.round, null)
        const home = await worker.request('dc.home', {})
        assert.deepEqual(home.designs.map((d) => d.slug).sort(), ['minimal', 'pricing'])
        const pricing = home.designs.find((d) => d.slug === 'pricing')!
        assert.equal(pricing.storageError?.file, name)
        assert.match(pricing.storageError?.detail ?? '', new RegExp(`pricing/${name.replace('.', '\\.')} is not valid JSON`))
        assert.equal(home.designs.find((d) => d.slug === 'minimal')!.storageError, null)
        // History still says the file can't be read, rather than "nothing sent yet".
        if (name === 'comments.json') await assert.rejects(worker.request('dc.rounds', { ws: 'w1', slug: 'pricing' }), /comments\.json is not valid JSON/)
      } finally {
        await worker.deactivate()
      }
    })
  }
}

// RR2-2 A: the status scanner reads a page only within the rendering budget, and only inside its design folder.
test('RR2-2: while the agent works, a page over the size limit is not read: it is a written page, not a placeholder', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true])
  // Over the 8 MB limit, and carrying the placeholder's mark: read whole, it made the design look half drawn.
  writeFileSync(path.join(root, 'fishbone-design/pricing/b2.html'), `<main data-dc-id="placeholder">x</main><!--${'x'.repeat(9 * 1024 * 1024)}-->`)
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  try {
    const status = await worker.request('dc.status', { ws: 'w1' })
    assert.equal(status.drawing?.slug, 'pricing')
    assert.equal(status.drawing?.mode, 'revising')
  } finally {
    await worker.deactivate()
  }
})

test('RR2-2: while the agent works, a page that links out of its design folder is not read', async () => {
  const root = makeRoot([])
  await initCanvas(root)
  drawDesign(root, 'pricing', 'Pricing page', [true, true])
  const outside = path.join(root, 'outside.html')
  writeFileSync(outside, '<html><body><main data-dc-id="placeholder">read through a link</main></body></html>')
  rmSync(path.join(root, 'fishbone-design/pricing/b2.html'))
  symlinkSync(outside, path.join(root, 'fishbone-design/pricing/b2.html'))
  const { worker } = await boot(root, { agents: [agentRow('working', Date.now() - 20_000)], storage: seenAMinuteAgo })
  try {
    const status = await worker.request('dc.status', { ws: 'w1' })
    assert.equal(status.drawing?.slug, 'pricing')
    // Read through the link, the outside file's placeholder mark made the design look half drawn.
    assert.equal(status.drawing?.mode, 'revising')
  } finally {
    await worker.deactivate()
  }
})
