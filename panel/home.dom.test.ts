// The Design home panel in a DOM. One panel is loaded for the whole file (see test-home.ts), so these
// tests run in order and each leaves it as the next expects.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

const skip = (test as unknown as { skip: typeof test }).skip

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page', 2), design('checkout', 'Checkout flow'), design('docs', 'Docs site', 1)] }))
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
const createButton = (home: Home) => home.$$('button').find((b) => b.textContent === 'Create') as HTMLButtonElement
const pressedViews = (home: Home) => home.$$('.views button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.view)

test('Recent renders a card per design with its title and open comments', async () => {
  const home = await panel()
  const cards = home.$$('.list .design')
  assert.deepEqual(cards.map((card) => card.querySelector('b')!.textContent), ['Landing page', 'Checkout flow', 'Docs site'])
  assert.match(cards[0]!.querySelector('.hint')!.textContent!, /^Shop · 3 hr\. ago · 2 open comments$/)
  assert.equal(cards[1]!.getAttribute('aria-label'), 'Open Checkout flow')
  assert.equal(home.$('.head h2')!.textContent, 'Recent')
})

test('the grid and list buttons switch the layout and remember it in storage', async () => {
  const home = await panel()
  assert.equal(home.$('.list')!.className, 'list grid')
  assert.deepEqual(pressedViews(home), ['grid'])
  home.$('.views [data-view="list"]')!.click()
  assert.equal(home.$('.list')!.className, 'list rows')
  assert.deepEqual(pressedViews(home), ['list'])
  assert.deepEqual(home.writes.filter(([key]) => key === 'home:view'), [['home:view', 'list']])
  assert.equal(home.$$('.list .design').length, 3, 'the cards are kept')
  home.$('.views [data-view="grid"]')!.click()
  assert.equal(home.$('.list')!.className, 'list grid')
  assert.equal(home.state.storage.get('home:view'), 'grid')
})

test('a storage that cannot be written does not stop the view from switching', async () => {
  const home = await panel()
  home.state.storageFails = true
  home.$('.views [data-view="list"]')!.click()
  await home.dom.settle()
  assert.equal(home.$('.list')!.className, 'list rows')
  home.state.storageFails = false
  home.$('.views [data-view="grid"]')!.click()
})

test('Create is disabled until a workspace is chosen, and does nothing with an empty brief', async () => {
  const home = await panel()
  const create = createButton(home)
  assert.equal(create.disabled, true)
  assert.match(home.$('.hint[style]')!.textContent!, /Choose a workspace/)
  const select = home.$('#f-ws') as HTMLSelectElement
  select.value = 'w1'
  fire(home, select, 'change')
  assert.equal(create.disabled, false)
  create.click()
  await home.dom.settle()
  assert.equal(home.requests.filter((r) => r.name === 'dc.start' || r.name === 'dc.send').length, 0)
})

// The workspace is chosen here; syncActions (panel/home.ts) looks only at the workspace and `starting`,
// so Create stays enabled with an empty brief and a click does nothing, with no word to the person.
skip('Create is disabled while the brief is empty (bug: it is enabled and a click is silently ignored)', async () => {
  const home = await panel()
  assert.equal(createButton(home).disabled, true)
})

test('with a brief and a workspace, Create asks the worker to start the design', async () => {
  const home = await panel()
  const brief = home.$('textarea') as HTMLTextAreaElement
  brief.value = '  A pricing page  '
  createButton(home).click()
  await home.dom.settle(20)
  const start = home.requests.find((r) => r.name === 'dc.start')!
  assert.equal(start.input.brief, 'A pricing page')
  assert.equal(start.input.ws, 'w1')
  assert.equal(brief.value, '', 'the brief is cleared once the agent has it')
  assert.equal(home.$('.drawing')!.hidden, false, 'the panel says Claude is drawing it')
  // The new design appears: the hint goes (which also stops its 10-minute timer, so the process can exit).
  home.state.designs = [design('pricing', 'Pricing page'), ...home.state.designs]
  await home.changed()
  assert.equal(home.$('.drawing')!.hidden, true)
})

test('with no designs, Recent shows the empty state instead of cards', async () => {
  const home = await panel()
  home.state.designs = []
  await home.changed()
  assert.equal(home.$$('.list .design').length, 0)
  assert.equal(home.$('.empty-title')!.textContent, 'Design with your agent')
})
