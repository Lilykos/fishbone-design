// T10: an artboard without a height follows its page's height, but not a page that grows with each resize it is given
// (a min-height of 100vh makes the page as tall as its frame, so every resize adds to it). The artboard pages do not run
// here: their size reports are posted by hand.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const frameHeight = (c: Mounted) => (c.$('[data-board="home"] iframe') as HTMLIFrameElement).style.height

// An artboard without a height: it follows its page (the fake's artboards have a fixed one).
const followingArtboard = [{ id: 'home', title: 'Home', file: 'home.html', width: 800, height: null, html: '<h1>Home</h1>', error: null, version: 'v-home', source: 's-home' }]

test('T10: an artboard follows its page when the page reports a new height, and stops when each resize only grows it again', async () => {
  const c = (m = await mountFake(Window, { artboards: followingArtboard as never }))
  await c.settle(400)
  fromPage(c, 'home', { type: 'ready', height: 700 })
  await c.settle(400)
  assert.equal(frameHeight(c), '700px', 'the page shows at its own height')
  fromPage(c, 'home', { type: 'size', height: 900 })
  await c.settle(400)
  assert.equal(frameHeight(c), '900px', 'a page that grows is followed once')
  // The 900 px frame makes the page 1100 px (the footer below a full-screen page): the same +200 answers our resize, so it stops.
  fromPage(c, 'home', { type: 'size', height: 1100 })
  await c.settle(400)
  assert.equal(frameHeight(c), '900px', 'the repeated growth is not followed')
  fromPage(c, 'home', { type: 'size', height: 1300 })
  await c.settle(400)
  assert.equal(frameHeight(c), '900px', 'nor the ones after it')
})

test('T10: the same growth again a good while later is new content, and is followed', async () => {
  const c = (m = await mountFake(Window, { artboards: followingArtboard as never }))
  await c.settle(400)
  fromPage(c, 'home', { type: 'ready', height: 700 })
  fromPage(c, 'home', { type: 'size', height: 900 })
  await c.settle(2300)
  // A second section opens, as tall as the first: nothing the canvas did made the page grow.
  fromPage(c, 'home', { type: 'size', height: 1100 })
  await c.settle(400)
  assert.equal(frameHeight(c), '1100px')
})
