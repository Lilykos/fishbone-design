// The "Sent to Claude" card waits for the agent to show something, and goes once the agent's turn ends or the design changes
// after the request, whether the brief became a new design or a revision of an existing one. One panel is loaded for the
// whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import type { Banner } from '../shared/protocol.ts'
import { design, loadHome, statusFor, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' }))
const send = async (home: Home, brief: string) => {
  home.$('.new')!.click()
  const box = home.$('textarea') as HTMLTextAreaElement
  box.value = brief
  box.dispatchEvent(new home.dom.win.Event('input', { bubbles: true }) as unknown as Event)
  ;(home.$('.cta .btn.pri') as HTMLButtonElement).click()
  await home.dom.settle(20)
}
const card = (home: Home) => home.$('.sent')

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
  assert.ok(!card(home))
})

test('it goes when a design changes after the request, and also when the agent finished while the panel looked away', async () => {
  const home = await panel()
  await send(home, 'a settings screen')
  assert.ok(card(home))
  home.state.designs = [{ ...design('landing', 'Landing page'), updatedAt: Date.now() + 1_000 }]
  await home.changed()
  assert.ok(!card(home), 'the existing design changed')
  home.state.designs = [design('landing', 'Landing page')]
  await home.changed()
  await send(home, 'a help page')
  assert.ok(card(home))
  const done = statusFor('w1', home.state.designs, { agentState: 'done' })
  await home.pushStatus({ ...done, agent: { ...done.agent, since: Date.now() + 1_000 } })
  assert.ok(!card(home), 'Orca says the agent finished after the request')
})

test('a question from the agent takes the place of the card, and the card does not come back once it is answered', async () => {
  const home = await panel()
  // The test before left the agent finished after its request; an idle agent is the start here.
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'idle' }))
  await send(home, 'a checkout page')
  assert.ok(card(home))
  const asking: Banner = { kind: 'needs-answer', tone: 'needs', text: 'Claude needs an answer', short: 'Claude needs an answer', slug: null, round: null }
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'needs-answer', banner: asking }))
  assert.ok(!card(home), 'the question is shown in place of the card')
  assert.equal(home.$('.bannerhost .callout .say')!.textContent, 'Claude needs an answer')
  await home.pushStatus(statusFor('w1', home.state.designs, { agentState: 'idle' }))
  assert.ok(!card(home), 'the card does not come back')
})
