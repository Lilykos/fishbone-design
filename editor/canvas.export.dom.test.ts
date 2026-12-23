// T09: Export PNG from an artboard's menu, and Export as HTML from the design's menus.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const click = (node: Element) => (node as HTMLElement).click()

/** A PNG header with the size, which is all the canvas reads of the picture. */
function png(width: number, height: number): ArrayBuffer {
  const bytes = new Uint8Array(32)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes.buffer
}

/** Mounts the canvas with Home loaded, the page's postMessage recorded, and Export PNG chosen in Home's menu. */
async function askForPng() {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  const asked: Array<{ type: string; id: string; width: number; height: number; scale: number }> = []
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: never) => void }).postMessage = (message) => void asked.push(message)
  click(c.$('[data-board="home"] .dc-board-size')!)
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export PNG')!)
  await c.settle(10)
  return { c, asked }
}

test('an artboard\'s menu offers Export PNG, which asks its page for the whole artboard at 2x', async () => {
  const { asked } = await askForPng()
  assert.equal(asked.length, 1)
  assert.deepEqual([asked[0]!.type, asked[0]!.width, asked[0]!.height, asked[0]!.scale], ['capture', 800, 600, 2])
})

test('the picture the page sends is saved through Save As, named from the design and the artboard', async () => {
  const { c, asked } = await askForPng()
  fromPage(c, 'home', { type: 'captured', id: asked[0]!.id, width: 1600, height: 1200, bytes: png(1600, 1200) })
  await c.settle(20)
  const saved = c.fake.called('saveFile')
  assert.equal(saved.length, 1)
  assert.deepEqual([saved[0]!.args[0], saved[0]!.args[2]], ['Landing page - Home.png', 'image/png'])
  await c.settle(80)
  assert.equal(c.$('.dc-toast')!.textContent!.trim(), 'Saved Landing page - Home.png')
})

test('a picture that is not the size asked for, or not a PNG, is never saved', async () => {
  const { c, asked } = await askForPng()
  fromPage(c, 'home', { type: 'captured', id: asked[0]!.id, width: 1600, height: 1200, bytes: png(1600, 900) })
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 0)
  await c.settle(80)
  assert.match(c.$('.dc-toast-error')!.textContent!, /Couldn't make a picture of Home\./)
  click(c.$('[data-board="home"] .dc-board-size')!)
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export PNG')!)
  await c.settle(10)
  fromPage(c, 'home', { type: 'captured', id: asked[1]!.id, width: 1600, height: 1200, bytes: new Uint8Array(32).buffer })
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 0)
})

test('a page that cannot be drawn says why in a plain sentence, offers the HTML export, and saves no file', async () => {
  const { c, asked } = await askForPng()
  fromPage(c, 'home', { type: 'capture-failed', id: asked[0]!.id, code: 'tainted', text: 'x' })
  await c.settle(20)
  await c.settle(80)
  const toast = c.$('.dc-toast-error')!
  assert.equal(toast.querySelector('.dc-toast-text')!.textContent, "Couldn't make a picture of Home. It draws an image that can't be read. Export the design as HTML instead.")
  assert.equal(c.fake.called('saveFile').length, 0)
  const offer = [...toast.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Export as HTML')!
  click(offer)
  await c.settle(30)
  assert.equal(c.fake.called('exportDesignHtml').length, 1)
  assert.deepEqual(c.fake.called('saveFile').map((call) => call.args[0]), ['Landing page.html'])
})

test('a capture nobody asked for, or from another page, is ignored', async () => {
  const { c, asked } = await askForPng()
  fromPage(c, 'pricing', { type: 'captured', id: asked[0]!.id, width: 1600, height: 1200, bytes: png(1600, 1200) })
  fromPage(c, 'home', { type: 'captured', id: 'other', width: 1600, height: 1200, bytes: png(1600, 1200) })
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 0)
  fromPage(c, 'home', { type: 'captured', id: asked[0]!.id, width: 1600, height: 1200, bytes: png(1600, 1200) })
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 1)
})

test('an artboard whose page is not running yet is loaded first, and drawn once it is ready', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  const asked: Array<{ type: string; id: string }> = []
  const frame = c.$('[data-board="home"] iframe') as HTMLIFrameElement
  ;(frame.contentWindow as unknown as { postMessage: (message: never) => void }).postMessage = (message) => void asked.push(message)
  click(c.$('[data-board="home"] .dc-board-size')!)
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export PNG')!)
  await c.settle(120)
  assert.equal(asked.filter((message) => message.type === 'capture').length, 0, 'nothing is asked of a page that is not ready')
  assert.equal(c.$('.dc-toast-error'), null, 'and no error is shown meanwhile')
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(120)
  const capture = asked.find((message) => message.type === 'capture')!
  assert.ok(capture, 'the picture is asked for once the page is ready')
  fromPage(c, 'home', { type: 'captured', id: capture.id, width: 1600, height: 1200, bytes: png(1600, 1200) })
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 1)
})

test('a second Export PNG while the first is being drawn asks for no second picture', async () => {
  const { c, asked } = await askForPng()
  click(c.$('[data-board="home"] .dc-board-size')!)
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export PNG')!)
  await c.settle(20)
  assert.equal(asked.filter((message) => message.type === 'capture').length, 1)
})

test('a page that reloads while it is drawn says so, and saves nothing', async () => {
  const { c } = await askForPng()
  click(c.$('[data-board="home"] .dc-board-reload')!)
  await c.settle(100)
  assert.match(c.$('.dc-toast-error')!.textContent!, /It changed while it was being drawn/)
  assert.equal(c.fake.called('saveFile').length, 0)
})

test('an artboard whose page is missing says so at once', async () => {
  const c = (m = await mountFake(Window, { artboards: [{ id: 'home', title: 'Home', file: 'home.html', width: 800, height: 600, html: null, error: null, version: 'v', source: 's' }] } as never))
  await c.settle(100)
  click(c.$('[data-board="home"] .dc-board-size')!)
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export PNG')!)
  await c.settle(80)
  assert.match(c.$('.dc-toast-error')!.textContent!, /Couldn't make a picture of Home\. Its page didn't load\./)
})

test('a Save As that Orca refuses in the click ends in a Save button, which takes the focus and stays', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  let refuse = true
  const api = c.fake.api as { saveFile?: (...args: unknown[]) => Promise<void> }
  const saveFile = api.saveFile!
  api.saveFile = async (...args) => {
    if (refuse) {
      refuse = false
      throw Object.assign(new Error('files.saveAs needs a user gesture'), { code: 'not_permitted' })
    }
    return saveFile(...args)
  }
  click(c.byName('More'))
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export as HTML')!)
  await c.settle(100)
  const toast = c.$('.dc-toast')!
  assert.equal(toast.classList.contains('dc-toast-error'), false, 'no failure is shown for the refused click')
  assert.match(toast.textContent!, /Landing page\.html is ready/)
  const save = [...toast.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Save')!
  assert.equal(c.dom.document.activeElement, save, 'Save has the focus, one key away')
  assert.ok([...toast.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Dismiss' || b.textContent!.trim() === 'Dismiss'), 'the offer stays until it is used or dismissed')
  click(save)
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 1)
  await c.settle(80)
  assert.match(c.$('.dc-toast')!.textContent!, /Saved Landing page\.html/)
})

test('the design\'s menus have Export as HTML next to the zip export, and it saves one .html file', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  click(c.byName('More'))
  const names = c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
  assert.ok(names.indexOf('Export as HTML') === names.indexOf('Export') + 1, names.join(' | '))
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export as HTML')!)
  await c.settle(30)
  const saved = c.fake.called('saveFile')
  assert.deepEqual([saved[0]!.args[0], saved[0]!.args[2]], ['Landing page.html', 'text/html'])
})

test('work that outlasts the click is offered with a Save button, which saves', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  const release = c.fake.hold('exportDesignHtml')
  click(c.byName('More'))
  click(c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === 'Export as HTML')!)
  const realNow = Date.now
  Date.now = () => realNow() + 10_000
  try {
    release()
    await c.settle(30)
  } finally {
    Date.now = realNow
  }
  assert.equal(c.fake.called('saveFile').length, 0, 'not saved without a click')
  await c.settle(80)
  const toast = c.$('.dc-toast')!
  assert.match(toast.textContent!, /Landing page\.html is ready/)
  click([...toast.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Save')!)
  await c.settle(20)
  assert.equal(c.fake.called('saveFile').length, 1)
})
