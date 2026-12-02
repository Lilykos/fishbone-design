import { assert, test } from 'orca/testing'
import { newDesignTarget, RESUME, sendLead, sheetModel, sheetState } from './send-sheet.ts'
import type { AgentRow } from '../shared/protocol.ts'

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
  const rows = [row('a', 's1', 'Claude 1'), row('b', 's2', 'Claude 2')]
  assert.equal(sendLead(sheetModel(rows, null), rows, null), 'Choose where to send this')
  assert.equal(sendLead(sheetModel(rows, 'claude:s2'), rows, 'b'), 'Send to Claude 2')
})

test('the New design card names its target by the same choice', () => {
  assert.equal(newDesignTarget([], 'Playground'), 'New Claude in Playground')
  assert.equal(newDesignTarget([row('a', 's1', 'Claude 1')], 'Playground'), 'Send to Claude 1')
})
