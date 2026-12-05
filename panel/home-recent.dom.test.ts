// The designs of other workspaces, and a design that can't be read. One panel is loaded for the whole file
// (see test-home.ts), so these tests run in order and each leaves it as the next expects.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, stateOf, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const other = (slug: string, title: string) => ({ ...design(slug, title), ws: 'w2', workspaceName: 'docs', project: 'Docs' })
// Two designs share a title, one in each workspace. No workspace is focused.
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page'), other('landing', 'Landing page'), design('checkout', 'Checkout flow')] }))
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
const allRows = (home: Home) => home.$$('section[aria-label="Designs"] .design').filter((row) => !row.closest('.others'))

test('before a workspace is chosen, the list is flat and each row says where it is', async () => {
  const home = await panel()
  assert.equal(allRows(home).length, 3)
  assert.equal(home.$('.more')!.hidden, true)
  assert.deepEqual(allRows(home).map((row) => row.querySelector('.s')!.textContent), ['2 artboards · High fidelity · Shop · main', '2 artboards · High fidelity · Docs · docs', '2 artboards · High fidelity · Shop · main'])
})

test('the chosen workspace\'s designs come first; the others are one row away, closed until opened', async () => {
  const home = await panel()
  const picker = home.$('#f-ws') as HTMLSelectElement
  picker.value = 'w1'
  fire(home, picker, 'change')
  assert.deepEqual(allRows(home).map((row) => row.querySelector('.t')!.textContent), ['Landing page', 'Checkout flow'])
  // The workspace is in the header, so the rows under it don't repeat it.
  assert.ok(!/Shop|main/.test(allRows(home)[0]!.querySelector('.s')!.textContent!))
  const more = home.$('.more')!
  assert.equal(more.hidden, false)
  assert.equal(more.textContent, '1 design in another workspace')
  assert.equal(more.getAttribute('aria-expanded'), 'false')
  assert.equal(home.$('.others')!.hidden, true)
})

test('opening the other workspaces lists their designs under the workspace\'s name, and is remembered', async () => {
  const home = await panel()
  home.$('.more')!.click()
  assert.deepEqual(home.writes.filter(([key]) => key === 'home:othersOpen'), [['home:othersOpen', true]])
  assert.equal(home.$('.more')!.getAttribute('aria-expanded'), 'true')
  assert.equal(home.$('.others .ws-heading')!.textContent, 'Docs · docs')
  assert.deepEqual(home.$$('.others .design .t').map((t) => t.textContent), ['Landing page'])
  home.$('.more')!.click()
  assert.equal(home.state.storage.get('home:othersOpen'), false)
  assert.equal(home.$('.others')!.hidden, true)
})

test('a filter finds designs in the other workspaces too, without changing what is remembered', async () => {
  const home = await panel()
  // A short list has no filter; a long one has it as its first row.
  const filter = home.$('.filter') as HTMLInputElement
  assert.equal(filter.hidden, true)
  const mineMany = Array.from({ length: 6 }, (_, at) => design(`more-${at}`, `More ${at}`))
  home.state.designs = [...home.state.designs, ...mineMany]
  await home.changed()
  assert.equal(filter.hidden, false)
  filter.value = 'docs'
  fire(home, filter, 'input')
  assert.deepEqual(allRows(home).map((row) => row.querySelector('.t')!.textContent), [])
  assert.equal(home.$('section[aria-label="Designs"] .linkrow.quiet')!.textContent, 'No designs match.')
  assert.equal(home.$('.others')!.hidden, false)
  assert.equal(home.state.storage.get('home:othersOpen'), false)
  filter.value = ''
  fire(home, filter, 'input')
  home.state.designs = home.state.designs.filter((d) => !d.slug.startsWith('more-'))
  await home.changed()
  assert.equal(home.$('.filter')!.hidden, true, 'a short list again')
})

test('a design that cannot be read shows a warning mark and says why, not a thumbnail', async () => {
  const home = await panel()
  const reason = 'broken/design.json is not valid JSON: Unexpected end of JSON input'
  home.state.designs = [{ ...design('broken', 'Broken design'), error: reason }, ...home.state.designs]
  await home.changed()
  const row = allRows(home).find((r) => r.querySelector('.t')!.textContent === 'Broken design')!
  assert.equal(row.title, reason)
  // The reason is on the row, under the title, not only in the tooltip (R8).
  assert.equal(row.querySelector('.s')!.textContent, "Can't be read · design.json has a syntax error.")
  assert.equal(row.querySelector('.pill')!.textContent, "Can't be read")
  assert.equal(row.querySelector('.thumb .warn')!.getAttribute('aria-label'), "This design can't be read")
  assert.equal(row.querySelector('.thumb iframe'), null)
  assert.equal(row.querySelector('.open')!.getAttribute('aria-label'), "Open Broken design, This design can't be read")
  assert.equal(home.$$('.design .warn').length, 1, 'only the broken design is marked')
})

test('a design that cannot be read in Needs you has nothing to send: its reason is the error, and its action is Open', async () => {
  const home = await panel()
  const reason = 'broken/design.json is not valid JSON: Unexpected end of JSON input'
  const broken = { ...design('broken', 'Broken design', 0, stateOf({ unsent: 3 })), error: reason }
  home.state.designs = [broken, ...home.state.designs.filter((d) => d.slug !== 'broken')]
  await home.changed()
  const row = home.$$('section[aria-label="Needs you"] .design').find((r) => r.querySelector('.t')!.textContent === 'Broken design')!
  assert.equal(row.querySelector('.s')!.textContent, "Can't be read. design.json has a syntax error.")
  assert.ok(!/not sent/.test(row.textContent!), 'the reason line is the error only')
  assert.equal(row.querySelectorAll('.acts .btn').length, 1, 'Open is the only action')
  const action = row.querySelector('.acts .btn') as HTMLButtonElement
  assert.equal(action.textContent, 'Open')
  assert.equal(action.getAttribute('aria-label'), 'Open Broken design')
  action.click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'broken' })
  assert.equal(home.requests.filter((r) => r.name === 'dc.start' || r.name === 'dc.send').length, 0, 'nothing is sent')
  home.state.designs = home.state.designs.filter((d) => d.slug !== 'broken')
  await home.changed()
})
