// Delivered is not the same as opened (review U4): once the agent has the brief, a later failure (storage, opening the canvas)
// says the request went out and what else failed, and never leaves Create looking like it should be pressed again.
// One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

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
const alertText = (home: Home) => card(home)?.querySelector('[role="alert"]')?.textContent ?? null
const count = (home: Home, name: string) => home.requests.filter((r) => r.name === name).length

test('the agent has the brief but the canvas did not open: it says so, with Open canvas to try again', async () => {
  const home = await panel()
  home.state.failing = ['dc.openCanvas']
  await send(home, 'a pricing page')
  assert.equal(count(home, 'dc.start'), 1)
  assert.ok(card(home), 'the Sent to card: the request went out')
  assert.match(card(home)!.textContent!, /Sent to Claude/)
  assert.equal(alertText(home), "Sent to Claude, but the canvas didn't open: the worker said no")
  assert.equal(home.$('.form .error')?.textContent ?? '', '', 'no error on the composer that would invite another Create')
  const retry = [...card(home)!.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Open canvas') as HTMLButtonElement
  assert.ok(retry, 'Open canvas to try again')
  home.state.failing = []
  retry.click()
  await home.dom.settle(20)
  assert.equal(count(home, 'dc.openCanvas'), 2)
  assert.equal(alertText(home), null, 'opened: the problem goes, the card stays')
  assert.ok(card(home))
  assert.equal(count(home, 'dc.start'), 1, 'nothing was sent again')
})

test('storage failing does not stop the brief going out, and once it is out the panel says what did not work', async () => {
  const home = await panel()
  home.state.storageFails = true
  await send(home, 'a help page')
  assert.equal(count(home, 'dc.start'), 2, 'sent, though the panel could not remember the workspace')
  assert.equal(count(home, 'dc.openCanvas'), 3, 'and the canvas still opens')
  assert.equal(alertText(home), "Sent to Claude, but the canvas won't show it on its way: no storage")
  home.state.storageFails = false
})

test('a brief that did not go out still says so on the composer, with the brief kept', async () => {
  const home = await panel()
  home.state.failing = ['dc.start']
  await send(home, 'an about page')
  assert.equal(home.$('.form .error')!.textContent, 'the worker said no')
  assert.equal((home.$('textarea') as HTMLTextAreaElement).value, 'an about page')
  home.state.failing = []
})
