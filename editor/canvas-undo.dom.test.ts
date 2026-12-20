// T13: Undo right after a drag takes back that drag (the drag is written first, so Undo has it), and a text undo
// the file refuses reloads the board, so no text stays on screen that the file does not have.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, mountFake, press, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const undoKey = (c: Mounted) => press(c, c.root, 'z', { metaKey: true })

test('T13: Undo within the quiet time after a drag undoes that drag, not the edit before it', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  await c.settle(400)
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '10px 20px' }, after: { translate: '50px 60px' } })
  undoKey(c)
  await c.settle(400)
  assert.deepEqual(
    c.fake.called('moveElement').map((call) => call.args[3]),
    [{ translate: '10px 20px' }, { translate: '50px 60px' }, { translate: '10px 20px' }],
    'the drag is written before Undo runs, and Undo writes its own before',
  )
})

test('T13: a text undo the file refuses reloads the board', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'ready', height: 600 })
  await c.settle(50)
  fromPage(c, 'home', { type: 'text-edited', target: { path: [0], index: 0 }, before: 'Welcome', after: 'Hi' })
  await c.settle(100)
  const wrap = c.$('[data-board="home"]') as HTMLElement
  assert.ok(!wrap.classList.contains('dc-loading'), 'the page is shown, not loading')
  c.fake.failNext('editText', new Error('home.html changed on disk'))
  undoKey(c)
  await c.settle(200)
  assert.ok(wrap.classList.contains('dc-loading'), 'the refused undo loads the board again, so the file’s text is shown')
})

test('T28: Ctrl+Y redoes a move that Undo took back', async () => {
  const c = (m = await mountFake(Window))
  await c.settle(100)
  fromPage(c, 'home', { type: 'moved', dcId: 'title', before: { translate: '' }, after: { translate: '10px 20px' } })
  await c.settle(400)
  undoKey(c)
  await c.settle(400)
  const writes = c.fake.called('moveElement').length
  press(c, c.root, 'y', { ctrlKey: true })
  await c.settle(400)
  assert.equal(c.fake.called('moveElement').length, writes + 1, 'Ctrl+Y writes the move back')
  assert.deepEqual(c.fake.called('moveElement').at(-1)!.args[3], { translate: '10px 20px' })
})
