// The "Sent to Claude" card waits for the agent to show something, and goes once the agent's turn ends or the design changes
// after the request, whether the brief became a new design or a revision of an existing one. One panel is loaded for the
// whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, statusFor, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' }))
const send = async (home: Home, brief: string) => {
  home.$('.new')!.click()
  const box = home.$('textarea') as HTMLTextAreaElement
  box.value = brief
  box.dispatchEvent(new home.dom.win.Event('input', { bubbles: true }) as unknown as Event)
  ;(home.$('.gorow .btn.pri') as HTMLButtonElement).click()
  await home.dom.settle(20)
}
const card = (home: Home) => home.$('.drawing')

test('the card says what is true for a new design and for a revision of an existing one', async () => {
  const home = await panel()
  await send(home, 'add a dark variant')
  assert.match(card(home)!.textContent!, /Sent to Claude/)
  assert.match(card(home)!.textContent!, /It shows up here and on the canvas as soon as something is drawn/)
  assert.ok(!/first artboard/.test(card(home)!.textContent!))
})

test('it stays while the agent has not finished or shown anything', async () => {
  const home = await panel()
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'idle' }))
  assert.ok(card(home))
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'working' }))
  assert.ok(card(home), 'working, but nothing drawn yet')
})

test('it goes when the agent\'s turn ends, though no new design appeared', async () => {
  const home = await panel()
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'done' }))
  assert.equal(card(home), null)
})

test('it goes when a design changes after the request, and also when the agent finished while the panel looked away', async () => {
  const home = await panel()
  await send(home, 'a settings screen')
  assert.ok(card(home))
  home.state.designs = [{ ...design('landing', 'Landing page'), updatedAt: Date.now() + 1_000 }]
  await home.changed()
  assert.equal(card(home), null, 'the existing design changed')
  home.state.designs = [design('landing', 'Landing page')]
  await home.changed()
  await send(home, 'a help page')
  assert.ok(card(home))
  const done = statusFor('w1', home.state.designs, { agentState: 'done' })
  await home.pushStatus({ ...done, agent: { ...done.agent, since: Date.now() + 1_000 } })
  assert.equal(card(home), null, 'Orca says the agent finished after the request')
})
