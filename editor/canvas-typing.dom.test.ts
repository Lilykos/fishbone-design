// T12: a change to the design while text is being typed in an artboard waits for the typing to end. The list
// refresh used to reload the page at once, which lost what was typed; the board then never checked for versions again.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

test('T12: a new version that comes while text is typed loads when the typing ends, not before', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(50)
  fromPage(c, 'home', { type: 'editing', on: true })
  // The agent changes the page and the design file, and the canvas is told the list changed.
  // A new object, not an edit: the canvas holds the objects the fake handed it, so an edit would show up without a reload.
  c.fake.state.artboards = c.fake.state.artboards.map((artboard) =>
    artboard.id === 'home' ? { ...artboard, html: '<h1>Changed</h1>', version: 'v-home-2' } : artboard)
  c.fake.state.version += 1
  c.handle.refresh(['landing'], true)
  await c.settle(400)
  const wrap = c.$('[data-board="home"]') as HTMLElement
  assert.ok(!wrap.classList.contains('dc-loading'), 'the page is not reloaded while its text is being typed')
  fromPage(c, 'home', { type: 'editing', on: false })
  await c.settle(50)
  assert.ok(wrap.classList.contains('dc-loading'), 'the new version loads once the typing is over')
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(50)
  assert.ok(!wrap.classList.contains('dc-loading'), 'and the board is ready again')
})

test('T12: when the typing ends with a new version waiting, the board loads what the file holds, which has the typing', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(50)
  fromPage(c, 'home', { type: 'editing', on: true })
  // The agent changes the page while the person types in it.
  c.fake.state.artboards = c.fake.state.artboards.map((artboard) =>
    artboard.id === 'home' ? { ...artboard, html: '<h1>Agent</h1>', version: 'v-home-2' } : artboard)
  c.fake.state.version += 1
  c.handle.refresh(['landing'], true)
  await c.settle(200)
  // The typed text is written (the file now holds the agent's change and the typing: the fake answers the write with version 'v'), then the typing is over.
  c.fake.state.artboards = c.fake.state.artboards.map((artboard) =>
    artboard.id === 'home' ? { ...artboard, html: '<h1>Agent and typed</h1>', version: 'v' } : artboard)
  c.fake.state.version += 1
  fromPage(c, 'home', { type: 'text-edited', target: { path: [0], index: 0 }, before: 'Welcome', after: 'Typed' })
  fromPage(c, 'home', { type: 'editing', on: false })
  await c.settle(400)
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  assert.ok(frame.srcdoc.includes('Agent and typed'), 'the page shown is the file as it is now, with the typing in it')
})
