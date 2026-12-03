// Orcanvas's settings, as the panel honours them. One panel is loaded for the whole file (see
// test-home.ts), so these tests share one set of settings and run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () =>
  (loaded ??= loadHome(Window, {
    designs: [design('landing', 'Landing page'), { ...design('docs-home', 'Docs home'), ws: 'w2', workspaceName: 'docs', project: 'Docs' }],
    focused: 'w1',
    settings: { designsList: 'list', showOtherWorkspaces: false, startKind: 'wireframe', defaultAgent: 'ask', openCanvasOnCreate: false },
  }))
const pressedViews = (home: Home) => home.$$('.views button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.view)
const createButton = (home: Home) => home.$$('button').find((b) => b.textContent === 'Create') as HTMLButtonElement
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)

test('"Designs list" is the view the panel opens on, when the person has not picked one in the panel', async () => {
  const home = await panel()
  assert.equal(home.$('.list')!.className, 'list rows')
  assert.deepEqual(pressedViews(home), ['list'])
})

test('"Show other workspaces" off hides the other workspaces\' designs', async () => {
  const home = await panel()
  assert.equal(home.$('.others')!.hidden, true)
})

test('"Start new designs as" sets the kind the card begins on', async () => {
  const home = await panel()
  const on = home.$$('.seg button').filter((b) => b.classList.contains('on')).map((b) => b.textContent)
  assert.deepEqual(on, ['Wireframe'])
})

test('"Default agent: ask each time" starts on a blank choice, and Create waits for one', async () => {
  const home = await panel()
  const agent = home.$('#f-agent') as HTMLSelectElement
  assert.equal(agent.value, '')
  const brief = home.$('textarea') as HTMLTextAreaElement
  brief.value = 'A pricing page'
  fire(home, brief, 'input')
  assert.equal(createButton(home).disabled, true, 'no agent chosen yet')
  agent.value = 'claude'
  fire(home, agent, 'change')
  assert.equal(createButton(home).disabled, false)
})

test('"Open the canvas on create" off starts the agent and leaves the canvas closed', async () => {
  const home = await panel()
  createButton(home).click()
  await home.dom.settle(20)
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.start').map((r) => r.input.agent), ['claude'])
  assert.equal(home.requests.some((r) => r.name === 'dc.openCanvas'), false)
  assert.equal([...home.state.storage.keys()].some((key) => key.startsWith('expectNew:')), false)
})

test('switching the view writes the setting too, and a change in Orca Settings switches the view', async () => {
  const home = await panel()
  home.$('.views [data-view="grid"]')!.click()
  await home.dom.settle(10)
  assert.deepEqual(home.settingWrites, [['designsList', 'grid']])
  await home.setSetting('designsList', 'list')
  assert.deepEqual(pressedViews(home), ['list'])
  await home.setSetting('showOtherWorkspaces', true)
  assert.equal(home.$('.others')!.hidden, false)
})
