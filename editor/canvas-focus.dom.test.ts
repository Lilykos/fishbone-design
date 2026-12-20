// T11: the canvas shortcuts keep working after a comment is closed (focus goes back to the canvas), and a Space
// held in an artboard pans the canvas the same way a Space held on the canvas does.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const picked = { dcId: 'title', path: 'body > h1:nth-of-type(1)', tag: 'h1', text: 'Welcome', html: '<h1>Welcome</h1>', rect: { x: 20, y: 30, width: 200, height: 40 } }
const viewport = { x: 20, y: 30, width: 200, height: 40 }

test('T11: after a comment is closed, the canvas has focus again and its shortcuts work without a click', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  press(c, c.root, 'c')
  fromPage(c, 'home', { type: 'pick', picked, viewport, crumbs: ['body', 'h1'] })
  const field = c.$('[data-testid="design-canvas-popover"] textarea') as HTMLTextAreaElement
  assert.ok(field, 'the comment box is open')
  field.focus()
  assert.equal(c.dom.document.activeElement, field)
  press(c, field, 'Escape')
  await c.settle(50)
  assert.equal(c.$('[data-testid="design-canvas-popover"]'), null, 'the comment box is closed')
  assert.equal(c.dom.document.activeElement, c.root, 'focus is back on the canvas, not on the page body')
})

test('T11: a Space held in an artboard pans the canvas, and letting it go or losing focus ends the pan', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  assert.equal(c.$('.dc-panning'), null, 'nothing pans before Space is held')
  fromPage(c, 'home', { type: 'space', held: true })
  assert.ok(c.$('.dc-panning'), 'a Space held in the artboard pans')
  fromPage(c, 'home', { type: 'space', held: false })
  assert.equal(c.$('.dc-panning'), null, 'letting Space go stops the pan')
})

test('T11: a Space held on the canvas is let go when the window loses focus', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  press(c, c.root, ' ')
  assert.ok(c.$('.dc-panning'), 'Space held on the canvas pans')
  // Switching to another window: the key's up never arrives here.
  c.dom.win.dispatchEvent(new c.dom.win.Event('blur') as never)
  assert.equal(c.$('.dc-panning'), null, 'the canvas stops panning')
})

test('T11: a Space held in an artboard whose page is loaded again is let go with the old page', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  fromPage(c, 'home', { type: 'space', held: true })
  assert.ok(c.$('.dc-panning'), 'a Space held in the artboard pans')
  // The agent changes the page: the old page is gone, and its keyup with it.
  c.fake.state.artboards = c.fake.state.artboards.map((artboard) =>
    artboard.id === 'home' ? { ...artboard, html: '<h1>Changed</h1>', version: 'v-home-2' } : artboard)
  c.fake.state.version += 1
  c.handle.refresh(['landing'], true)
  await c.settle(400)
  assert.equal(c.$('.dc-panning'), null, 'the canvas does not go on panning')
})
