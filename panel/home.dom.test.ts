// The fishbone Design panel in a DOM: the header, the sections, the "+ New" composer and first run. One panel is
// loaded for the whole file (see test-home.ts), so these tests run in order and each leaves it as the next expects.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, stateOf, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const mine = () => [
  design('pricing', 'Pricing page', 0, stateOf({ resolved: 2 })),
  design('onboarding', 'Onboarding flow', 3, stateOf({ unsent: 3 })),
  design('checkout', 'Checkout flow', 0, stateOf({}, true)),
  design('verbatim', 'Verbatim · Identity directions'),
]
const panel = () => (loaded ??= loadHome(Window, { designs: mine(), focused: 'w1' }))
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
// The rows of a card; the other workspaces' rows (closed behind their own row) are not part of what it lists.
const section = (home: Home, name: string) => home.$$(`section[aria-label="${name}"] .design`).filter((row) => !row.closest('.others'))
const titles = (rows: HTMLElement[]) => rows.map((row) => row.querySelector('.t')!.textContent)
const createButton = (home: Home) => home.$('.cta .btn.pri') as HTMLButtonElement
const type = (home: Home, text: string) => {
  const brief = home.$('textarea') as HTMLTextAreaElement
  brief.value = text
  fire(home, brief, 'input')
}

test('the header has the mark, the name, the workspace picker and the gear; + New is the Designs card\'s control', async () => {
  const home = await panel()
  assert.ok(home.$('.top .logo svg'), 'the logo is drawn inline')
  assert.equal(home.$('h1.wm [role="img"]')!.getAttribute('aria-label'), 'fishbone Design', 'the wordmark names the panel')
  assert.ok(home.$('.wm svg'), 'the wordmark is drawn inline')
  assert.equal(home.$('.wspick .label')!.textContent, 'Shop · main')
  assert.deepEqual([...(home.$('#f-ws') as HTMLSelectElement).options].map((o) => o.text), ['Choose a workspace to start in.', 'Shop · main', 'Docs · docs'])
  assert.equal(home.$('.top .ib')!.getAttribute('aria-label'), 'Settings')
  assert.equal(home.$('.top .new'), null, '+ New left the header')
  assert.equal(home.$('section[aria-label="Designs"] .st .push .new')!.textContent, 'New', 'it is the one control on the Designs card\'s title row')
  assert.equal(home.$('.new')!.className.includes('pri'), true, 'and the one primary button')
})

test('Needs you and Designs list the workspace\'s designs, with why and when', async () => {
  const home = await panel()
  assert.deepEqual(titles(section(home, 'Needs you')), ['Pricing page', 'Onboarding flow'])
  assert.equal(home.$('section[aria-label="Needs you"] .count')!.textContent, '2')
  const [pricing, onboarding] = section(home, 'Needs you')
  assert.equal(pricing!.querySelector('.s')!.textContent, '2 comments resolved.')
  assert.equal(onboarding!.querySelector('.s')!.textContent, '3 comments not sent yet.')
  const buttons = (row: HTMLElement) => [...row.querySelectorAll('.acts .btn')].map((b) => b.textContent)
  assert.deepEqual(buttons(pricing!), ['Review changes', 'Later'], 'a review has Review changes, and Later on the first one')
  assert.deepEqual(buttons(onboarding!), ['Send'], 'comments not sent yet have Send')
  // Every design is in Designs, as a row with its state and its age. No Working section: what is drawing shows its state on its row.
  assert.equal(home.$('section[aria-label="Working"] .design'), null)
  const all = section(home, 'Designs').filter((row) => row.classList.contains('mini'))
  assert.deepEqual(titles(all), ['Pricing page', 'Onboarding flow', 'Checkout flow', 'Verbatim · Identity directions'])
  assert.equal(home.$('section[aria-label="Designs"] .count')!.textContent, '4')
  assert.equal(all[0]!.querySelector('.w')!.textContent, '3h')
  assert.deepEqual(all.map((row) => row.querySelector('.pill')?.textContent ?? null), ['To review', '3 to send', 'Working', null])
  assert.deepEqual(all.map((row) => row.dataset.mark), ['review', 'unsent', 'working', 'rest'])
  assert.equal(all[3]!.querySelector('.s')!.textContent, '2 artboards · High fidelity')
})

test('a row opens its design on the canvas, and Send opens it for sending', async () => {
  const home = await panel()
  const [pricing, onboarding] = section(home, 'Needs you')
  ;(pricing!.querySelector('.open') as HTMLElement).click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'pricing' })
  ;(onboarding!.querySelector('.acts .btn') as HTMLElement).click()
  await home.dom.settle()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.open').at(-1)!.input, { ws: 'w1', slug: 'onboarding' })
  const intent = home.state.storage.get('openIntent:w1') as { slug: string; intent: string; at: number }
  assert.deepEqual({ slug: intent.slug, intent: intent.intent }, { slug: 'onboarding', intent: 'send' }, 'the canvas is told to show the send flow')
  assert.ok(Math.abs(Date.now() - intent.at) < 5_000, 'with the time it was asked, so a stale note can be told')
})

test('when the canvas cannot be opened, Send takes its note back and says so on the row', async () => {
  const home = await panel()
  home.state.storage.delete('openIntent:w1')
  home.state.failing = ['dc.open']
  const onboarding = section(home, 'Needs you')[1]!
  ;(onboarding.querySelector('.acts .btn') as HTMLElement).click()
  await home.dom.settle()
  assert.equal(home.state.storage.has('openIntent:w1'), false)
  assert.match(onboarding.querySelector('.note')!.textContent!, /^Couldn.t open “Onboarding flow”/)
  home.state.failing = []
})

test('the panel asks the worker to watch the chosen workspace, once', async () => {
  const home = await panel()
  assert.deepEqual(home.requests.filter((r) => r.name === 'dc.watch').map((r) => r.input), [{ ws: 'w1' }])
})

test('a burst of changes is one refresh, 300 ms after the last', async () => {
  const home = await panel()
  const reads = () => home.requests.filter((r) => r.name === 'dc.home').length
  const before = reads()
  home.ping()
  home.ping()
  home.ping()
  await home.dom.settle(100)
  assert.equal(reads(), before, 'not yet')
  await home.dom.settle(340)
  assert.equal(reads(), before + 1)
})

test('a refresh keeps the rows it already has: the same nodes, in place, and the focus on them', async () => {
  const home = await panel()
  const row = () => section(home, 'Designs').filter((r) => r.classList.contains('mini'))[1]!
  const before = row()
  ;(before.querySelector('.open') as HTMLElement).focus()
  await home.changed()
  assert.equal(row(), before, 'the row was not rebuilt or moved')
  assert.equal(home.dom.document.activeElement, before.querySelector('.open'))
  // A new design at the top moves the others down without rebuilding them.
  home.state.designs = [design('new-one', 'New one'), ...home.state.designs]
  await home.changed()
  assert.deepEqual(titles(section(home, 'Designs').filter((r) => r.classList.contains('mini'))).slice(0, 2), ['New one', 'Pricing page'])
  assert.ok(section(home, 'Designs').includes(before))
  home.state.designs = home.state.designs.slice(1)
  await home.changed()
})

test('the workspace picker shows that workspace\'s designs and the headline says what is there', async () => {
  const home = await panel()
  assert.equal(home.$('.headline .hl-pill')!.textContent, '1 design waiting for your review')
  assert.equal(home.$('.headline .hl-rest')!.textContent, '3 comments to send')
  const picker = home.$('#f-ws') as HTMLSelectElement
  picker.value = 'w2'
  fire(home, picker, 'change')
  assert.equal(section(home, 'Designs').length, 0)
  assert.equal(home.$('.wspick .label')!.textContent, 'Docs · docs')
  assert.equal(home.$('.headline')!.hidden, true, 'no headline before there is a design')
  assert.equal(home.$('.hello')!.hidden, false, 'a workspace with no design is a first run')
  picker.value = 'w1'
  fire(home, picker, 'change')
  assert.equal(section(home, 'Designs').filter((r) => r.classList.contains('mini')).length, 4)
})

test('+ New opens the composer card on its own screen, and Cancel returns to the list', async () => {
  const home = await panel()
  home.$('.new')!.click()
  assert.equal(home.$('.composescreen')!.hidden, false)
  assert.equal(home.$('.sections')!.hidden, true)
  assert.equal(home.$('.bannerhost')!.hidden, true)
  assert.equal(home.$('.composercard .st h2')!.textContent, 'New design')
  assert.equal(home.$('.composercard .st .cancel')!.textContent, 'Cancel', 'Cancel is the card\'s one control')
  assert.equal((home.$('.composercard .st .cancel') as HTMLElement).hidden, false)
  assert.equal(home.dom.document.activeElement, home.$('textarea'))
  home.$('.cancel')!.click()
  assert.equal(home.$('.composescreen')!.hidden, true)
  assert.equal(home.$('.sections')!.hidden, false)
  assert.equal(home.dom.document.activeElement, home.$('.new'))
})

test('Escape leaves the composer and keeps what was typed', async () => {
  const home = await panel()
  home.$('.new')!.click()
  type(home, 'A pricing page')
  home.$('textarea')!.dispatchEvent(new home.dom.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as unknown as Event)
  assert.equal(home.$('.composescreen')!.hidden, true)
  home.$('.new')!.click()
  assert.equal((home.$('textarea') as HTMLTextAreaElement).value, 'A pricing page')
  type(home, '')
  home.$('.cancel')!.click()
})

test('the composer explains wireframe and high fidelity, and starts on the setting\'s kind', async () => {
  const home = await panel()
  home.$('.new')!.click()
  const kinds = home.$$('.kind')
  assert.deepEqual(kinds.map((k) => k.querySelector('b')!.textContent), ['Wireframe', 'High fidelity', 'Agent decides'])
  assert.equal(kinds[0]!.querySelector('span')!.textContent, 'Grey boxes, quick to change')
  assert.equal(kinds[1]!.querySelector('span')!.textContent, 'Real type, colour and copy')
  assert.deepEqual(home.$$('.kind input').filter((i) => (i as HTMLInputElement).checked).map((i) => (i as HTMLInputElement).value), ['prototype'])
  home.$('.cancel')!.click()
})

test('Create is disabled until there is text, and does nothing with an empty brief', async () => {
  const home = await panel()
  home.$('.new')!.click()
  assert.equal(createButton(home).disabled, true)
  type(home, '   ')
  assert.equal(createButton(home).disabled, true, 'a brief of spaces is still empty')
  createButton(home).click()
  await home.dom.settle()
  assert.equal(home.requests.filter((r) => r.name === 'dc.start' || r.name === 'dc.send').length, 0)
  type(home, 'A pricing page')
  assert.equal(createButton(home).disabled, false)
  type(home, '')
  home.$('.cancel')!.click()
})

test('with a brief, Create starts the design, returns to the list and says it is on its way', async () => {
  const home = await panel()
  home.$('.new')!.click()
  type(home, '  A pricing page  ')
  createButton(home).click()
  await home.dom.settle(20)
  const start = home.requests.find((r) => r.name === 'dc.start')!
  assert.deepEqual(start.input, { ws: 'w1', brief: 'A pricing page', kind: 'prototype', agent: 'claude' })
  assert.equal((home.$('textarea') as HTMLTextAreaElement).value, '', 'the brief is cleared once the agent has it')
  assert.equal(home.$('.composescreen')!.hidden, true, 'back on the list')
  assert.match(home.$('.sent')!.textContent!, /Sent to Claude/)
  assert.match(home.$('.sent')!.textContent!, /A pricing page/)
  // The new design appears: the note goes (which also stops its 10-minute timer, so the process can exit).
  home.state.designs = [design('pricing-2', 'Pricing page 2'), ...home.state.designs]
  await home.changed()
  assert.equal(home.$('.sent'), null)
})

test('Cmd+Enter in the brief creates too', async () => {
  const home = await panel()
  home.$('.new')!.click()
  const before = home.requests.filter((r) => r.name === 'dc.start').length
  type(home, 'A settings screen')
  home.$('textarea')!.dispatchEvent(new home.dom.win.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }) as unknown as Event)
  await home.dom.settle(20)
  assert.equal(home.requests.filter((r) => r.name === 'dc.start').length, before + 1)
})

test('T25: the Enter that picks an IME candidate in the brief creates nothing, and the Escape that cancels one keeps the composer', async () => {
  const home = await panel()
  home.$('.new')!.click()
  const before = home.requests.filter((r) => r.name === 'dc.start').length
  type(home, 'A settings screen')
  const brief = home.$('textarea')!
  brief.dispatchEvent(new home.dom.win.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, isComposing: true, bubbles: true }) as unknown as Event)
  await home.dom.settle(20)
  assert.equal(home.requests.filter((r) => r.name === 'dc.start').length, before)
  brief.dispatchEvent(new home.dom.win.KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }) as unknown as Event)
  await home.dom.settle(20)
  assert.equal(home.$('.composescreen')!.hidden, false, 'still on the composer')
})

test('with no designs the panel shows the first run: the explanation, three steps and the composer', async () => {
  const home = await panel()
  home.state.designs = []
  await home.changed()
  assert.equal(home.$('.hello')!.hidden, false)
  assert.equal(home.$('.hello h2')!.textContent, 'Design with your agent, on a canvas')
  assert.match(home.$('.hello p')!.textContent!, /^Claude draws your idea as HTML artboards\./)
  assert.deepEqual(home.$$('.steps li').map((li) => li.querySelector('b')!.textContent), ['Describe', 'Claude draws', 'Comment'])
  assert.ok(home.$('.firstrun .composer'), 'the composer sits under the steps')
  assert.equal(home.$('.sections')!.querySelectorAll('.design').length, 0)
  assert.equal(home.$('.alt .link')!.textContent, 'Import a .zip')
  assert.equal(home.$('.alt .ell')!.textContent, 'Have a design already?')
  assert.equal((home.$('.composercard .st .cancel') as HTMLElement).hidden, true, 'the first run has no Cancel: there is nothing to go back to')
  assert.equal(home.$('.composercard .st h2')!.textContent, 'New design')
})
