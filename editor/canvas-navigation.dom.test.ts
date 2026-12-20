// T05: an artboard whose frame navigated by itself (a meta refresh, its own script, a page that loads itself again)
// is loaded again from the design, and nothing the other page sends counts. The artboard pages do not run here:
// the frame's load and the page's messages are posted by hand. The Chrome test (runtime.chromium.test.ts) shows
// what a real frame does.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const frameOf = (c: Mounted) => c.$('[data-board="home"] iframe') as HTMLIFrameElement
const tokenOf = (frame: HTMLIFrameElement) => /var TOKEN = "([A-Za-z0-9]*)"/.exec(frame.srcdoc)![1]!
/**
 * The frame loads once more. The canvas's own page loads once by itself in the fake window (as in a browser), so a load
 * posted here is another document in the frame: the page navigated.
 */
const loaded = (c: Mounted) => frameOf(c).dispatchEvent(new c.dom.win.Event('load') as unknown as Event)
/** A message as a page that is not the design's would post it: from the same window, without the load's token. */
const fromStranger = (c: Mounted, message: Record<string, unknown>) =>
  c.dom.win.dispatchEvent(new c.dom.win.MessageEvent('message', { data: { mark: 'design-canvas/1', ...message }, source: frameOf(c).contentWindow as never }))
const toasts = (c: Mounted) => c.$$('.dc-toast').length

async function ready(c: Mounted) {
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(20)
}

test('T05: a frame that loads again by itself is set to the design again, with a new token', async () => {
  const c = (m = await mountFake(Window))
  await ready(c)
  const before = tokenOf(frameOf(c))
  // The page took the frame to another document (a meta refresh or a script does this): a load the canvas did not ask for.
  loaded(c)
  await c.settle(20)
  assert.notEqual(tokenOf(frameOf(c)), before, 'the design is set in the frame again')
  assert.ok((c.$('[data-board="home"]') as HTMLElement).classList.contains('dc-loading'), 'and the board waits for it')
  // What the old page says carries the old token.
  c.dom.win.dispatchEvent(new c.dom.win.MessageEvent('message', { data: { mark: 'design-canvas/1', token: before, type: 'uneditable', reason: 'no-text' }, source: frameOf(c).contentWindow as never }))
  await c.settle(20)
  assert.equal(toasts(c), 0, 'the page that left is not listened to')
  fromPage(c, 'home', { type: 'ready', height: 600 })
  fromPage(c, 'home', { type: 'uneditable', reason: 'no-text' })
  await c.settle(20)
  assert.equal(toasts(c), 1, 'the design reloaded is')
})

test('T05: a page without the token is not listened to, even from the board\'s own frame', async () => {
  const c = (m = await mountFake(Window))
  await ready(c)
  fromStranger(c, { type: 'uneditable', reason: 'no-text' })
  await c.settle(20)
  assert.equal(toasts(c), 0, 'a message from a page that took the frame over, before its load is seen, is ignored')
  fromPage(c, 'home', { type: 'uneditable', reason: 'no-text' })
  await c.settle(20)
  assert.equal(toasts(c), 1, 'the control: the design\'s own message is heard')
})

test('T05: a second ready from the frame means the page loaded itself again', async () => {
  const c = (m = await mountFake(Window))
  await ready(c)
  const first = tokenOf(frameOf(c))
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(20)
  assert.notEqual(tokenOf(frameOf(c)), first, 'the design is set in the frame again')
})

test('T05: a frame that loaded and never reported ready is not the design\'s page, and the design is set again', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  const first = tokenOf(frameOf(c))
  // Its own load has come and no ready with it (a script that navigated at once): the canvas waits a moment for the ready, then sets the design again.
  await c.settle(1300)
  assert.notEqual(tokenOf(frameOf(c)), first)
})

test('T05: a page that keeps leaving is not loaded again for ever; the board offers Reload', async () => {
  const c = (m = await mountFake(Window))
  await ready(c)
  loaded(c)
  await c.settle(20)
  const again = tokenOf(frameOf(c))
  fromPage(c, 'home', { type: 'ready', height: 600 })
  loaded(c)
  loaded(c)
  await c.settle(50)
  assert.equal(tokenOf(frameOf(c)), again, 'the second leave in a row is left alone')
  const wrap = c.$('[data-board="home"]') as HTMLElement
  assert.ok(!wrap.classList.contains('dc-loading'), 'no shimmer for a page that is not coming')
  assert.ok(c.$$('button').some((b) => /reload/i.test(b.textContent ?? '')), 'the Reload button is there')
})
