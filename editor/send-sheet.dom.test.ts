import { assert, afterEach, beforeEach, test } from 'orca/testing'
import { Window } from 'happy-dom'
import { openSendSheet, type SheetOptions } from './send-sheet.ts'
import type { AgentRow } from '../shared/protocol.ts'

// happy-dom stands in for the browser DOM that send-sheet.ts draws into. Its globals are set only
// while these tests run, and the previous values are put back afterwards.
const GLOBALS = ['window', 'document', 'HTMLElement', 'Option', 'Event', 'KeyboardEvent'] as const
const g = globalThis as unknown as Record<string, unknown>
let saved: Record<string, unknown> = {}
let win: Window
let host: HTMLElement

// happy-dom has no Option constructor, and send-sheet.ts builds its <select> with `new Option(...)`:
// this returns the same kind of element.
function FakeOption(text = '', value = '', defaultSelected = false, selected = false) {
  const option = win.document.createElement('option')
  option.text = text
  option.value = value
  option.selected = selected
  return option
}

beforeEach(() => {
  win = new Window()
  saved = Object.fromEntries(GLOBALS.map((name) => [name, g[name]]))
  const fake: Record<string, unknown> = {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Option: FakeOption,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
  }
  for (const name of GLOBALS) g[name] = fake[name]
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  host.remove()
  win.close()
  for (const name of GLOBALS) {
    if (saved[name] === undefined) delete g[name]
    else g[name] = saved[name]
  }
})

const row = (terminalId: string, sessionId: string, title: string): AgentRow => ({
  terminalId,
  title,
  agent: 'claude',
  state: 'waiting',
  sessionId,
})

const open = (overrides: Partial<SheetOptions>): Promise<boolean> =>
  openSendSheet({ host, text: '', rows: [], preferred: null, onSend: async () => {}, onLaunch: async () => {}, ...overrides })

const buttons = (): HTMLButtonElement[] => [...host.querySelectorAll('button')]
const byLabel = (label: string): HTMLButtonElement => buttons().find((b) => b.textContent?.trim() === label)!

test('the sheet shows the exact request text', async () => {
  const text = 'Read design/landing/.requests/2026-11-26T10-00-00-comments.md and do what it asks.\n  <b>kept</b> & "as is"'
  const pending = open({ text, rows: [row('a', 's1', 'Claude')] })
  assert.equal(host.querySelector('pre')?.textContent, text)
  byLabel('Cancel').click()
  assert.equal(await pending, false)
})

test('with a summary the sheet shows it, and the request with its commands is behind the disclosure', async () => {
  const text = 'Please revise the design. Then run: node design/.canvas/dc.mjs resolve minimal 1 "<what you changed>"'
  const pending = open({ text, summary: '1 comment on Minimal › A\n\n#1 · Paragraph\n    Bigger', rows: [row('a', 's1', 'Claude')] })
  assert.equal(host.querySelector('pre')?.textContent, '1 comment on Minimal › A\n\n#1 · Paragraph\n    Bigger')
  assert.ok(!/node |dc\.mjs/.test(host.querySelector('pre')!.textContent!))
  const full = host.querySelector('details')!
  assert.equal(full.querySelector('summary')?.textContent, 'Show what the agent will read')
  assert.equal(full.querySelector('pre')?.textContent, text)
  byLabel('Cancel').click()
  assert.equal(await pending, false)
})

test('with two agents and none recorded, Send is disabled until one is chosen', async () => {
  let sent = ''
  const pending = open({
    rows: [row('a', 's1', 'Claude 1'), row('b', 's2', 'Claude 2')],
    preferred: null,
    onSend: async (terminalId) => {
      sent = terminalId
    },
  })
  const select = host.querySelector('select')!
  const send = byLabel('Send')
  assert.equal(select.value, '')
  assert.equal(send.disabled, true)
  select.value = 'b'
  select.dispatchEvent(new Event('change'))
  assert.equal(send.disabled, false)
  send.click()
  assert.equal(await pending, true)
  assert.equal(sent, 'b')
})

test('the sheet leads with where it goes, and the explanation is plain words behind a disclosure', async () => {
  const pending = open({ rows: [], text: 'Read design/x/.requests/a.md' })
  assert.equal(host.querySelector('.dc-lead')?.textContent, 'Send to Claude · new terminal')
  const how = host.querySelector('details.dc-how')!
  assert.equal(how.querySelector('summary')?.textContent, 'How this is sent')
  assert.equal(how.querySelector('pre'), null, 'no monospace in the explanation')
  assert.equal(how.hasAttribute('open'), false)
  byLabel('Cancel').click()
  await pending
})

test('with no agent, the send sheet can launch Codex instead of the default Claude', async () => {
  let launched = ''
  const pending = open({
    rows: [],
    onLaunch: async (agent) => {
      launched = agent
    },
  })
  const select = host.querySelector('select')!
  assert.deepEqual(buttons().map((b) => b.textContent?.trim()), ['Cancel', 'Start Claude and send'])
  const codex = [...select.options].find((option) => option.textContent === 'New Codex session')!
  select.value = codex.value
  select.dispatchEvent(new Event('change'))
  byLabel('Start Codex and send').click()
  assert.equal(await pending, true)
  assert.equal(launched, 'codex')
})

test('cancelling the native picker leaves the draft unconfirmed', async () => {
  let pickerOpened = false
  let confirmed = false
  const pending = open({
    onConfirm() { confirmed = true },
    onPickAgent: async () => {
      pickerOpened = true
      return false
    },
  })
  byLabel('Choose agent…').click()
  assert.equal(await pending, false)
  assert.equal(pickerOpened, true)
  assert.equal(confirmed, false)
})

test('while onSend is pending, Cancel is disabled and Escape does not close the sheet', async () => {
  let finishSend: () => void = () => {}
  let sent = ''
  const pending = open({
    rows: [row('a', 's1', 'Claude')],
    onSend: (terminalId) => {
      sent = terminalId
      return new Promise<void>((resolve) => {
        finishSend = resolve
      })
    },
  })
  byLabel('Send').click()
  assert.equal(sent, 'a')
  assert.equal(host.querySelector('.dc-primary')?.textContent?.trim(), 'Sending…')
  assert.equal(byLabel('Cancel').disabled, true)
  host.querySelector('.dc-sheet')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.notEqual(host.querySelector('.dc-sheet-veil'), null)
  finishSend()
  assert.equal(await pending, true)
  assert.equal(host.querySelector('.dc-sheet-veil'), null)
})

test('a failed send shows its error above the buttons, and Send is usable again', async () => {
  const pending = open({
    rows: [row('a', 's1', 'Claude')],
    onSend: async () => {
      throw new Error('terminal closed')
    },
  })
  byLabel('Send').click()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const error = host.querySelector('.dc-error')!
  assert.equal(error.textContent?.trim(), "Couldn't send. terminal closed")
  assert.equal(error.nextElementSibling?.className, 'dc-sheet-acts')
  assert.equal(byLabel('Send').disabled, false)
  byLabel('Cancel').click()
  assert.equal(await pending, false)
})

test('Cancel stays disabled while a launch is pending, however long it takes', async () => {
  let finishLaunch: () => void = () => {}
  const pending = open({ rows: [], onLaunch: () => new Promise<void>((resolve) => (finishLaunch = resolve)) })
  byLabel('Start Claude and send').click()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(byLabel('Cancel').disabled, true)
  finishLaunch()
  assert.equal(await pending, true)
})
