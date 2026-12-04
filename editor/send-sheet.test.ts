import { assert, test } from 'orca/testing'
import { commentsSummary, newDesignTarget, RESUME, sendLead, sheetModel, sheetState } from './send-sheet.ts'
import type { AgentRow } from '../shared/protocol.ts'
import type { Comment, Manifest } from '../shared/design.ts'

const row = (terminalId: string, sessionId: string, title = 'Claude'): AgentRow => ({ terminalId, title, agent: 'claude', state: 'waiting', sessionId })

test('with no agent the sheet offers Launch and no Send', () => {
  const m = sheetModel([], null)
  assert.equal(m.canSend, false)
  assert.equal(m.offerLaunch, true)
  assert.deepEqual(m.options, [])
})

test('the recorded session is preselected among several agents', () => {
  const m = sheetModel([row('a', 's1'), row('b', 's2')], 'claude:s2')
  assert.equal(m.selected, 'b')
  assert.equal(m.canSend, true)
})

test('with several agents and no record, nothing is preselected', () => {
  const m = sheetModel([row('a', 's1'), row('b', 's2')], null)
  assert.equal(m.selected, null)
  assert.equal(m.canSend, false)
  assert.equal(m.options.length, 2)
})

test('a lone agent is preselected', () => {
  assert.equal(sheetModel([row('a', 's1')], null).selected, 'a')
})

test('a recorded agent that is not running is offered for resume', () => {
  const m = sheetModel([row('a', 'other')], 'codex:s-gone')
  assert.equal(m.resume, 'codex')
  assert.equal(m.selected, RESUME)
  assert.equal(m.canSend, true)
})

test('the sheet cannot be cancelled while its action runs', () => {
  const state = sheetState()
  assert.equal(state.requestClose(), true)
  state.busy = true
  assert.equal(state.requestClose(), false)
})

test('the sheet leads with where the request goes', () => {
  assert.equal(sendLead(sheetModel([], null), [], null), 'Send to Claude · new terminal')
  const rows = [row('a', 's1', 'Fishbone-design new request…'), row('b', 's2', 'Fishbone-design new request…')]
  assert.equal(sendLead(sheetModel(rows, null), rows, null), 'Choose where to send this')
  assert.equal(sendLead(sheetModel(rows, 'claude:s2'), rows, 'b'), 'Send to Claude')
})

test('the New design card names its target by the same choice', () => {
  assert.equal(newDesignTarget([], 'Playground'), 'New Claude in design · Playground')
  assert.equal(newDesignTarget([row('a', 's1', 'Fishbone-design new request…')], 'Playground'), 'Send to Claude')
})

const manifest = { version: 1, title: 'Minimal', kind: 'other', artboards: [
  { id: 'a', title: 'A', file: 'a.html', width: 390 },
  { id: 'b', title: 'B', file: 'b.html', width: 390 },
] } as unknown as Manifest
const pin = (number: number, artboardId: string, body: string): Comment => ({
  id: `c-${number}`, number, body, status: 'pending', createdAt: 1,
  anchor: { artboardId, path: 'body > p', tag: 'p', text: 'Hello there', html: '<p>', rect: { x: 0, y: 0, width: 1, height: 1 } },
}) as Comment
const nameOf = () => 'Paragraph'

test('the batch summary names the design and the artboard, and lists each pin by its number', () => {
  const summary = commentsSummary(manifest, [pin(1, 'a', 'Bigger'), pin(3, 'a', 'Rounder\nand softer')], nameOf)
  assert.equal(summary, '2 comments on Minimal › A\n\n#1 · Paragraph\n    Bigger\n#3 · Paragraph\n    Rounder\n    and softer')
})

test('a batch across artboards names each place by its artboard, and reads no commands or data ids', () => {
  const summary = commentsSummary(manifest, [pin(1, 'a', 'Bigger'), pin(2, 'b', 'Lighter')], nameOf)
  assert.ok(/^2 comments on Minimal\n/.test(summary), summary)
  assert.match(summary, /#2 · B · Paragraph/)
  assert.ok(!/node |dc\.mjs|data-dc-id/.test(summary))
})
