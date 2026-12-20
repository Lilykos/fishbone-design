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

// ---- A real modal (review U3): every control in the Tab cycle, the page behind inert, focus back to the trigger ----

const tab = (shiftKey = false): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
  ;(document.activeElement as HTMLElement).dispatchEvent(event)
  return event
}
const label = (node: Element | null): string => (node as HTMLElement | null)?.textContent?.trim() || (node as HTMLElement | null)?.tagName || ''

test('Tab and Shift+Tab cycle through the disclosures too, not only the buttons and the picker', async () => {
  const rows = [row('t1', 's1', 'Claude')]
  void open({ rows, text: 'Read design/x.md', summary: '2 comments' })
  const summaries = [...host.querySelectorAll('summary')].map(label)
  assert.deepEqual(summaries, ['Show what the agent will read', 'How this is sent'])
  const send = host.querySelector<HTMLButtonElement>('.dc-primary')!
  send.focus()
  assert.equal(tab().defaultPrevented, true)
  assert.equal(label(document.activeElement), 'Show what the agent will read', 'Tab from the last control goes to the first disclosure')
  assert.equal(tab(true).defaultPrevented, true)
  assert.equal(document.activeElement, send, 'Shift+Tab from the first disclosure goes to Send')
  host.querySelector<HTMLSelectElement>('select')!.focus()
  assert.equal(tab(true).defaultPrevented, false, 'Shift+Tab from the picker goes back to "How this is sent", the browser moves it')
})

test('while the sheet is open everything behind it is inert, and closing it with Escape puts focus back on the trigger', async () => {
  const toolbar = document.createElement('div')
  const trigger = document.createElement('button')
  trigger.textContent = 'Send'
  toolbar.append(trigger)
  host.before(toolbar)
  const sibling = document.createElement('div')
  host.append(sibling)
  trigger.focus()
  const closed = open({ rows: [row('t1', 's1', 'Claude')], text: 'x' })
  assert.equal(toolbar.hasAttribute('inert'), true, 'the page outside the sheet')
  assert.equal(sibling.hasAttribute('inert'), true, 'the canvas next to the sheet')
  assert.equal(host.querySelector('.dc-sheet-veil')!.closest('[inert]'), null, 'never the sheet itself')
  ;(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  assert.equal(await closed, false)
  assert.equal(toolbar.hasAttribute('inert'), false)
  assert.equal(sibling.hasAttribute('inert'), false)
  assert.equal(document.activeElement, trigger)
  toolbar.remove()
})

test('a part of the page that was inert before the sheet opened stays inert after it closes', async () => {
  const already = document.createElement('div')
  already.setAttribute('inert', '')
  host.before(already)
  const closed = open({ rows: [row('t1', 's1', 'Claude')], text: 'x' })
  host.querySelector<HTMLButtonElement>('.dc-ghost')!.click()
  assert.equal(await closed, false)
  assert.equal(already.hasAttribute('inert'), true)
  already.remove()
})

test('T26: while Codex starts, the Send button says Starting Codex, not Claude', async () => {
  let finishLaunch: () => void = () => {}
  const pending = open({ rows: [], onLaunch: () => new Promise<void>((resolve) => (finishLaunch = resolve)) })
  const select = host.querySelector('select')!
  const codex = [...select.options].find((option) => option.textContent === 'New Codex session')!
  select.value = codex.value
  select.dispatchEvent(new Event('change'))
  byLabel('Start Codex and send').click()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const label = buttons().map((b) => b.textContent?.trim()).join(' | ')
  assert.ok(label.includes('Starting Codex'), `the busy button names Codex: ${label}`)
  assert.ok(!label.includes('Claude'), `and never Claude: ${label}`)
  finishLaunch()
  assert.equal(await pending, true)
})

test('T26: a busy Codex is named as busy, not Claude', async () => {
  const codexRow: AgentRow = { terminalId: 'c1', title: 'Codex', agent: 'codex', state: 'working', sessionId: 's1' }
  void open({ rows: [codexRow] })
  const hints = [...host.querySelectorAll<HTMLElement>('.dc-hint')].filter((node) => !node.hidden).map((node) => node.textContent)
  assert.deepEqual(hints, ["Codex is busy. It will read this when it's free."])
})

test('T28: Ctrl+Enter in the sheet sends, as the Send button does', () => {
  // onSend runs before the sheet closes, so the test reads it at once rather than waiting for the sheet to finish.
  let sent = ''
  void open({ rows: [row('a', 's1', 'Claude')], onSend: async (terminalId) => void (sent = terminalId) })
  host.querySelector('.dc-sheet')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
  assert.equal(sent, 'a')
})
