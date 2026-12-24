// T08: an artboard's width is dragged on its right edge, keyed, or picked from the size menu, and saved once.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

/** Mounts the canvas at 100%, so a pointer's pixels are the artboard's pixels. */
async function mount(): Promise<Mounted> {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  press(c, c.root, '1')
  return c
}

const handleOf = (c: Mounted, id = 'home') => {
  const handle = c.$(`[data-board="${id}"] .dc-board-resize`)!
  handle.setPointerCapture = () => {}
  return handle
}
const fire = (c: Mounted, node: Element, type: string, x: number) =>
  node.dispatchEvent(new c.dom.win.PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 10, pointerId: 1 }) as unknown as Event)
const widthOf = (c: Mounted, id = 'home') => (c.$(`[data-board="${id}"] iframe`) as HTMLIFrameElement).style.width
const readout = (c: Mounted, id = 'home') => c.$(`[data-board="${id}"] .dc-board-readout`)!
const calls = (c: Mounted) => c.fake.called('resizeArtboard').map((call) => call.args)
const undoKey = (c: Mounted) => press(c, c.root, 'z', { metaKey: true })
const redoKey = (c: Mounted) => press(c, c.root, 'z', { metaKey: true, shiftKey: true })

test('dragging the right edge changes the width live and saves once, on release', async () => {
  const c = await mount()
  const handle = handleOf(c)
  assert.equal(handle.getAttribute('role'), 'slider')
  assert.ok(handle.getAttribute('aria-label')!.includes('Home'))
  assert.equal(handle.tabIndex, 0)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 150)
  assert.equal(widthOf(c), '850px')
  assert.equal(readout(c).textContent, '850 px')
  fire(c, handle, 'pointermove', 200)
  assert.equal(widthOf(c), '900px')
  assert.equal(c.$('[data-board="home"]')!.style.width, '900px')
  assert.deepEqual(calls(c), [], 'nothing is saved while the edge is held')
  fire(c, handle, 'pointerup', 200)
  await c.settle(20)
  assert.deepEqual(calls(c), [['landing', 'home', 900]])
  assert.equal(readout(c).hidden, true)
  assert.equal(c.$('.dc-board-size[aria-label*="Home"]')!.textContent!.startsWith('900'), true)
})

test('the neighbours are laid out again around the new width', async () => {
  const c = await mount()
  await c.settle(50)
  const before = parseInt(c.$('[data-board="pricing"]')!.style.left)
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 300)
  fire(c, handle, 'pointerup', 300)
  await c.settle(50)
  assert.equal(parseInt(c.$('[data-board="pricing"]')!.style.left), before + 200)
})

test('a drag snaps to Mobile, Tablet and Desktop within 8 screen px, and names the device', async () => {
  const c = await mount()
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 130)
  assert.equal(widthOf(c), '834px', '830 is 4 px from Tablet')
  assert.equal(readout(c).textContent, '834 px · Tablet')
  fire(c, handle, 'pointermove', 120)
  assert.equal(widthOf(c), '820px', '14 px away does not snap')
  assert.equal(readout(c).textContent, '820 px')
  fire(c, handle, 'pointermove', 100 + (1440 - 800) - 6)
  assert.equal(widthOf(c), '1440px')
  assert.equal(readout(c).textContent, '1440 px · Desktop')
  fire(c, handle, 'pointermove', 100 + (390 - 800) + 7)
  assert.equal(readout(c).textContent, '390 px · Mobile')
  fire(c, handle, 'pointerup', 0)
  await c.settle(20)
  assert.deepEqual(calls(c), [['landing', 'home', 390]])
})

test('the width stays within 160 and 4096', async () => {
  const c = await mount()
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', -5000)
  assert.equal(widthOf(c), '160px')
  fire(c, handle, 'pointermove', 9000)
  assert.equal(widthOf(c), '4096px')
  fire(c, handle, 'pointerup', 9000)
  await c.settle(20)
  assert.deepEqual(calls(c), [['landing', 'home', 4096]])
})

test('a drag cancelled by the system puts the width back and saves nothing', async () => {
  const c = await mount()
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 300)
  fire(c, handle, 'pointercancel', 300)
  await c.settle(20)
  assert.equal(widthOf(c), '800px')
  assert.deepEqual(calls(c), [])
})

test('releasing at the width it had saves nothing', async () => {
  const c = await mount()
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 300)
  fire(c, handle, 'pointermove', 100)
  fire(c, handle, 'pointerup', 100)
  await c.settle(20)
  assert.deepEqual(calls(c), [])
})

test('the size label opens a menu of device widths, and Back returns to the width the design was opened with', async () => {
  const c = await mount()
  const size = c.$('[data-board="home"] .dc-board-size')!
  assert.equal(size.tagName, 'BUTTON')
  size.click()
  const items = () => c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
  assert.deepEqual(items(), ['Mobile 390', 'Tablet 834', 'Desktop 1440', 'Ask for variants…', 'Build this artboard…', 'Export PNG'], 'no Back while the width is the opening one')
  c.$$('.dc-popup .dc-menu-pick')[1]!.click()
  await c.settle(20)
  assert.deepEqual(calls(c), [['landing', 'home', 834]])
  assert.equal(widthOf(c), '834px')
  size.click()
  assert.deepEqual(items(), ['Mobile 390', 'Tablet 834', 'Desktop 1440', 'Back to 800 px', 'Ask for variants…', 'Build this artboard…', 'Export PNG'])
  assert.equal(c.$$('.dc-popup .dc-menu-pick')[1]!.getAttribute('aria-checked'), 'true')
  c.$$('.dc-popup .dc-menu-pick')[3]!.click()
  await c.settle(20)
  assert.deepEqual(calls(c).at(-1), ['landing', 'home', 800])
  assert.equal(widthOf(c), '800px')
})

test('Undo and Redo take a width back and bring it again', async () => {
  const c = await mount()
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 200)
  fire(c, handle, 'pointerup', 200)
  await c.settle(20)
  undoKey(c)
  await c.settle(50)
  assert.deepEqual(calls(c).at(-1), ['landing', 'home', 800])
  assert.equal(widthOf(c), '800px')
  redoKey(c)
  await c.settle(50)
  assert.deepEqual(calls(c).at(-1), ['landing', 'home', 900])
  assert.equal(widthOf(c), '900px')
})

test('the handle works from the keyboard: Left and Right by 10 px, Shift by 1 px, saved after the last key', async () => {
  const c = await mount()
  const handle = handleOf(c)
  handle.focus()
  for (let i = 0; i < 3; i++) press(c, handle, 'ArrowRight')
  assert.equal(widthOf(c), '830px')
  assert.equal(handle.getAttribute('aria-valuenow'), '830')
  press(c, handle, 'ArrowLeft', { shiftKey: true })
  assert.equal(widthOf(c), '829px')
  assert.deepEqual(calls(c), [], 'not saved yet')
  await c.settle(700)
  assert.deepEqual(calls(c), [['landing', 'home', 829]])
  undoKey(c)
  await c.settle(50)
  assert.deepEqual(calls(c).at(-1), ['landing', 'home', 800])
})

test('a keyed width is saved when the focus leaves, and before Undo', async () => {
  const c = await mount()
  const handle = handleOf(c)
  handle.focus()
  press(c, handle, 'ArrowRight')
  undoKey(c)
  await c.settle(60)
  assert.deepEqual(calls(c), [['landing', 'home', 810], ['landing', 'home', 800]])
})

test('Enter on the handle opens the size menu', async () => {
  const c = await mount()
  const handle = handleOf(c)
  handle.focus()
  press(c, handle, 'Enter')
  assert.equal(c.$$('.dc-popup .dc-menu-pick').length, 6)
})

test('the artboard\'s menu opens from a right-click on its label even when the label has no room for the size', async () => {
  const c = await mount()
  const size = c.$('[data-board="home"] .dc-board-size') as HTMLElement
  size.hidden = true
  c.$('[data-board="home"] .dc-board-label')!.dispatchEvent(new c.dom.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }) as unknown as Event)
  const items = c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
  assert.ok(items.includes('Export PNG'), items.join(', '))
})

test('a right-click on the page itself opens the artboard\'s menu at the pointer, and does nothing in Preview', async () => {
  const c = await mount()
  fromPage(c, 'home', { type: 'board-menu', x: 100, y: 80 })
  const items = c.$$('.dc-popup .dc-menu-pick').map((item) => item.textContent!.trim())
  assert.ok(items.includes('Export PNG') && items.some((item) => item.startsWith('Tablet')), items.join(', '))
  assert.equal((c.$('.dc-popup') as HTMLElement).style.transformOrigin, 'top left', 'placed from the pointer, not under the label')
  // A second right-click elsewhere moves the menu: there is still one.
  fromPage(c, 'home', { type: 'board-menu', x: 200, y: 300 })
  assert.equal(c.$$('.dc-popup').length, 1)
  press(c, c.root, 'Escape')
  press(c, c.root, 'p')
  fromPage(c, 'home', { type: 'board-menu', x: 100, y: 80 })
  assert.equal(c.$$('.dc-popup').length, 0, 'Preview leaves the page its own menu')
})

test('Preview has no handle, and the other tools do', async () => {
  const c = await mount()
  for (const tool of ['h', 'c', 'v']) {
    press(c, c.root, tool)
    assert.equal(handleOf(c).hidden, false, tool)
  }
  press(c, c.root, 'p')
  assert.equal(c.root.dataset.mode, 'preview')
  assert.equal(handleOf(c).hidden, true)
  assert.equal(handleOf(c, 'pricing').hidden, true)
})

test('a width that cannot be saved is put back and says so', async () => {
  const c = await mount()
  c.fake.failNext('resizeArtboard', new Error('disk full'))
  const handle = handleOf(c)
  fire(c, handle, 'pointerdown', 100)
  fire(c, handle, 'pointermove', 200)
  fire(c, handle, 'pointerup', 200)
  await c.settle(50)
  assert.equal(widthOf(c), '800px')
  assert.ok(c.$$('.dc-toast').some((toast) => /Couldn't save the width/.test(toast.textContent!)))
  undoKey(c)
  await c.settle(20)
  assert.equal(calls(c).length, 1, 'there is nothing to undo')
})
