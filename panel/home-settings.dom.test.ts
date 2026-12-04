// fishbone Design's settings, as the panel honours them. One panel is loaded for the whole file (see
// test-home.ts), so these tests share one set of settings and run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () =>
  (loaded ??= loadHome(Window, {
    designs: [design('landing', 'Landing page'), { ...design('docs-home', 'Docs home'), ws: 'w2', workspaceName: 'docs', project: 'Docs' }],
    focused: 'w1',
    settings: { designsList: 'grid', showOtherWorkspaces: false, startKind: 'wireframe', defaultAgent: 'ask', openCanvasOnCreate: false },
  }))
const createButton = (home: Home) => home.$('.gorow .btn.pri') as HTMLButtonElement
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)

test('"Designs list" is the layout the panel opens on', async () => {
  const home = await panel()
  assert.equal(home.$$('section[aria-label="All designs"] .grid .design.card').length, 1)
})

test('"Show other workspaces" off hides the other workspaces\' designs', async () => {
  const home = await panel()
  assert.equal(home.$('.more')!.hidden, true)
})

test('"Start new designs as" sets the kind the composer begins on', async () => {
  const home = await panel()
  const on = home.$$('.kind input').filter((i) => (i as HTMLInputElement).checked).map((i) => (i as HTMLInputElement).value)
  assert.deepEqual(on, ['wireframe'])
  assert.equal((home.$('textarea') as HTMLTextAreaElement).placeholder, 'Checkout flow, mobile, 4 screens')
})

test('"Default agent: ask each time" starts on a blank choice, and Create waits for one', async () => {
  const home = await panel()
  home.$('.new')!.click()
  const agent = home.$('#f-agent') as HTMLSelectElement
  assert.equal(agent.value, '')
  assert.equal(home.$('.agent .label')!.textContent, 'Choose an agent')
  const brief = home.$('textarea') as HTMLTextAreaElement
  brief.value = 'A pricing page'
  fire(home, brief, 'input')
  assert.equal(createButton(home).disabled, true, 'no agent chosen yet')
  agent.value = 'claude'
  fire(home, agent, 'change')
  assert.equal(createButton(home).disabled, false)
  assert.equal(home.$('.agent .label')!.textContent, 'Claude')
})

test('"Open the canvas on create" off starts the agent and leaves the canvas closed', async () => {
  const home = await panel()
  createButton(home).click()
  await home.dom.settle(20)
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.start').map((r) => r.input.agent), ['claude'])
  assert.equal(home.requests.some((r) => r.name === 'dc.openCanvas'), false)
  assert.equal([...home.state.storage.keys()].some((key) => key.startsWith('expectNew:')), false)
})

test('a change in Orca Settings re-lays the list and shows the other workspaces at once', async () => {
  const home = await panel()
  await home.setSetting('designsList', 'list')
  assert.equal(home.$$('section[aria-label="All designs"] .design.mini').length, 1)
  assert.equal(home.$$('section[aria-label="All designs"] .grid').length, 0)
  await home.setSetting('showOtherWorkspaces', true)
  assert.equal(home.$('.more')!.hidden, false)
})

test('a change in Orca Settings moves the kind the composer starts on, until the person picks one', async () => {
  const home = await panel()
  await home.setSetting('startKind', 'prototype')
  assert.deepEqual(home.$$('.kind input').filter((i) => (i as HTMLInputElement).checked).map((i) => (i as HTMLInputElement).value), ['prototype'])
  const other = home.$$('.kind input')[2] as HTMLInputElement
  other.checked = true
  fire(home, other, 'change')
  await home.setSetting('startKind', 'wireframe')
  assert.deepEqual(home.$$('.kind input').filter((i) => (i as HTMLInputElement).checked).map((i) => (i as HTMLInputElement).value), ['other'], 'the person\'s own pick holds')
})
