// The Workspace picker follows the focused workspace: on a workspace.changed event, and when the panel is
// shown again, unless the person picked one by hand since the last change. One panel is loaded for the
// whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w2' }))
const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
const picker = (home: Home) => home.$('#f-ws') as HTMLSelectElement
const showAgain = (home: Home) => {
  document.dispatchEvent(new home.dom.win.Event('visibilitychange') as unknown as Event)
  return home.dom.settle(10)
}

test('the picker starts on the focused workspace', async () => {
  const home = await panel()
  assert.equal(picker(home).value, 'w2')
})

test('a change of the focused workspace moves the picker to it', async () => {
  const home = await panel()
  home.state.focused = 'w1'
  await home.emit('workspace.changed')
  assert.equal(picker(home).value, 'w1')
})

test('a pick by hand holds against the next change, and the change after that is followed', async () => {
  const home = await panel()
  picker(home).value = 'w2'
  fire(home, picker(home), 'change')
  assert.equal(picker(home).value, 'w2')
  home.state.focused = 'w1'
  await home.emit('workspace.changed')
  assert.equal(picker(home).value, 'w2', 'the person picked w2 since the last change')
  await home.emit('workspace.changed')
  assert.equal(picker(home).value, 'w1')
})

test('showing the panel again catches up with the focused workspace', async () => {
  const home = await panel()
  home.state.focused = 'w2'
  await showAgain(home)
  assert.equal(picker(home).value, 'w2')
})

test('showing the panel again does not undo a pick by hand', async () => {
  const home = await panel()
  picker(home).value = 'w1'
  fire(home, picker(home), 'change')
  home.state.focused = 'w2'
  await showAgain(home)
  assert.equal(picker(home).value, 'w1')
})
