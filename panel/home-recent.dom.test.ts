// Recent in a DOM, once a workspace is chosen: its designs first under its name, the others in a
// disclosure (closed until opened), and a design that can't be read is marked. One panel is loaded for
// the whole file (see test-home.ts), so these tests run in order and each leaves it as the next expects.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const other = (slug: string, title: string) => ({ ...design(slug, title), ws: 'w2', workspaceName: 'docs', project: 'Docs' })
// Two designs share a title, one in each workspace.
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page'), other('landing', 'Landing page'), design('checkout', 'Checkout flow')] }))
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
const others = (home: Home) => home.$('.others') as HTMLDetailsElement

test('before a workspace is chosen, Recent is one flat list with no disclosure', async () => {
  const home = await panel()
  assert.equal(home.$$('.list .design').length, 3)
  assert.equal(others(home).hidden, true)
  assert.equal(home.$('.ws-heading')!.hidden, true)
})

test('the chosen workspace comes first under its name; the others sit in a closed disclosure', async () => {
  const home = await panel()
  const picker = home.$('#f-ws') as HTMLSelectElement
  picker.value = 'w1'
  fire(home, picker, 'change')
  assert.equal(home.$('.ws-heading')!.textContent, 'Shop · main')
  const current = home.$$('.list .design').filter((card) => !card.closest('.others'))
  assert.deepEqual(current.map((card) => card.querySelector('b')!.textContent), ['Landing page', 'Checkout flow'])
  // The heading above names the workspace, so a card under it shows only its age (R8).
  assert.equal(current[0]!.querySelector('.ws'), null, 'no repeated workspace under the heading')
  assert.match(current[0]!.querySelector('.sub')!.textContent!, /^\d+ hr\. ago$/)
  assert.equal(others(home).hidden, false)
  assert.equal(others(home).open, false)
  assert.equal(home.$('.others > summary')!.textContent, 'Other workspaces (1)')
  // The other workspace's copy of the same title says where it is.
  const [copy] = home.$$('.others .list .design')
  assert.equal(copy!.querySelector('b')!.textContent, 'Landing page')
  assert.equal(copy!.querySelector('.ws')!.textContent, 'Docs · docs')
})

test('opening the disclosure is remembered in storage', async () => {
  const home = await panel()
  others(home).open = true
  fire(home, others(home), 'toggle')
  assert.deepEqual(home.writes.filter(([key]) => key === 'home:othersOpen'), [['home:othersOpen', true]])
  others(home).open = false
  fire(home, others(home), 'toggle')
  assert.equal(home.state.storage.get('home:othersOpen'), false)
})

test('a design that cannot be read shows a warning mark and its reason as the tooltip, not a thumbnail', async () => {
  const home = await panel()
  const reason = 'broken/design.json is not valid JSON: Unexpected end of JSON input'
  home.state.designs = [{ ...design('broken', 'Broken design'), error: reason }, ...home.state.designs]
  await home.changed()
  const card = home.$$('.list .design').find((c) => c.querySelector('b')!.textContent === 'Broken design')!
  assert.equal(card.title, reason)
  // The reason also says so on the card, under the title, not only in the tooltip (R8).
  assert.equal(card.querySelector('b')!.nextElementSibling!.textContent, "Can't be read. design.json has a syntax error.")
  assert.equal(card.querySelector('.thumb .warn')!.getAttribute('aria-label'), "This design can't be read")
  assert.equal(card.querySelector('.thumb iframe'), null)
  assert.equal(home.$$('.list .design .warn').length, 1, 'only the broken design is marked')
})
