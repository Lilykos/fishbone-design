// Pictures on comments (T06) in the real canvas over a fake API: paste, pick and drop in the composer, thumbnails with a remove button,
// the same thumbnails in the popover and the Review thread, the larger view, and the words for a file that can't be used.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { fromPage, makeComment, mountFake, press, type Mounted, type as typeInto, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const mount = async (comments?: ReturnType<typeof makeComment>[]) => (m = await mountFake(Window, comments ? { comments } : {}))
const click = (node: Element) => (node as HTMLElement).click()
const picked = { dcId: 'title', path: 'body > h1:nth-of-type(1)', tag: 'h1', text: 'Welcome', html: '<h1>Welcome</h1>', rect: { x: 20, y: 30, width: 200, height: 40 } }
const viewport = { x: 20, y: 30, width: 200, height: 40 }
const popoverNode = (c: Mounted) => c.$('[data-testid="design-canvas-popover"]')!
const lightbox = (c: Mounted) => c.$('[data-testid="design-canvas-lightbox"]')
const file = (c: Mounted, name: string, type = 'image/png', size = 10) => new c.dom.win.File([new Uint8Array(size)], name, { type }) as unknown as File
const event = (c: Mounted, type: string, extra: Record<string, unknown> = {}) => {
  const e = new c.dom.win.Event(type, { bubbles: true, cancelable: true }) as unknown as Event
  for (const [key, value] of Object.entries(extra)) Object.defineProperty(e, key, { value })
  return e
}
function newComment(c: Mounted) {
  press(c, c.root, 'c')
  fromPage(c, 'home', { type: 'pick', picked, viewport, crumbs: ['body', 'main', 'h1'] })
  return popoverNode(c)
}
const area = (c: Mounted) => popoverNode(c).querySelector('textarea') as HTMLTextAreaElement
const picker = (c: Mounted) => popoverNode(c).querySelector('input[type="file"]') as HTMLInputElement
const paste = (c: Mounted, files: File[]) => {
  const e = event(c, 'paste', { clipboardData: { files, types: ['Files'] } })
  area(c).dispatchEvent(e)
  return e
}
async function pick(c: Mounted, files: File[]) {
  ;(picker(c) as unknown as { files: File[] }).files = files
  picker(c).dispatchEvent(event(c, 'change'))
  await c.settle(30)
}
const thumbs = (c: Mounted) => [...popoverNode(c).querySelectorAll<HTMLElement>('.dc-pic')]
const message = (c: Mounted) => popoverNode(c).querySelector('.dc-pic-msg')!.textContent

test('a pasted image shows as a thumbnail with a remove button, and goes with the comment', async () => {
  const c = await mount()
  newComment(c)
  const shot = file(c, 'shot.png')
  const e = paste(c, [shot])
  assert.equal(e.defaultPrevented, true, 'the picture is taken, not typed')
  await c.settle(30)
  assert.equal(thumbs(c).length, 1)
  assert.ok(popoverNode(c).querySelector('.dc-pic img'))
  assert.ok(c.byName('Remove image 1'))
  typeInto(c, area(c), 'Like this')
  click(c.byName('Add comment'))
  await c.settle()
  const [, body, , images] = c.fake.called('addComment')[0]!.args as [string, string, unknown, File[]]
  assert.equal(body, 'Like this')
  assert.deepEqual(images, [shot])
  // The saved comment's card in the thread has its thumbnail.
  assert.equal(c.$('.dc-item[data-comment="c-new4"]')!.querySelectorAll('.dc-pic-open').length, 1)
})

test('pasted words still go into the comment', async () => {
  const c = await mount()
  newComment(c)
  const e = paste(c, [])
  assert.equal(e.defaultPrevented, false)
  assert.equal(thumbs(c).length, 0)
})

test('Attach image opens the picker, and picked files become thumbnails; each can be removed before saving', async () => {
  const c = await mount()
  newComment(c)
  const attach = c.byName('Attach image')
  let opened = 0
  picker(c).addEventListener('click', () => opened++)
  click(attach)
  assert.equal(opened, 1)
  assert.match(picker(c).accept, /image\/png.*image\/jpeg.*image\/webp.*image\/gif/)
  await pick(c, [file(c, 'a.png'), file(c, 'b.jpg', 'image/jpeg')])
  assert.equal(thumbs(c).length, 2)
  assert.ok(c.byName('View image 2 larger'))
  click(c.byName('Remove image 1'))
  assert.equal(thumbs(c).length, 1)
  assert.equal(c.dom.document.activeElement, attach, 'focus goes back to Attach image')
  typeInto(c, area(c), 'x')
  click(c.byName('Add comment'))
  await c.settle()
  const images = c.fake.called('addComment')[0]!.args[3] as File[]
  assert.deepEqual(images.map((f) => f.name), ['b.jpg'])
})

test('a dropped image is taken; a dropped zip is left to the import', async () => {
  const c = await mount()
  newComment(c)
  const wrap = area(c).parentElement!
  const drop = event(c, 'drop', { dataTransfer: { files: [file(c, 'd.webp', 'image/webp')], types: ['Files'] } })
  wrap.dispatchEvent(drop)
  await c.settle(30)
  assert.equal(drop.defaultPrevented, true)
  assert.equal(thumbs(c).length, 1)
  const zip = event(c, 'drop', { dataTransfer: { files: [file(c, 'x.zip', 'application/zip')], types: ['Files'] } })
  wrap.dispatchEvent(zip)
  assert.equal(zip.defaultPrevented, false)
  assert.equal(thumbs(c).length, 1)
})

test('a file that is the wrong type, empty or too large says why, and a fourth image is refused', async () => {
  const c = await mount()
  newComment(c)
  await pick(c, [file(c, 'icon.svg', 'image/svg+xml')])
  assert.equal(message(c), 'Use a PNG, JPEG, WebP or GIF image.')
  await pick(c, [file(c, 'big.png', 'image/png', 5 * 1024 * 1024 + 1)])
  assert.equal(message(c), 'That image is over 5 MB. Use a smaller one.')
  await pick(c, [file(c, 'none.png', 'image/png', 0)])
  assert.equal(message(c), 'That image file is empty.')
  assert.equal(thumbs(c).length, 0)
  await pick(c, [file(c, '1.png'), file(c, '2.png'), file(c, '3.gif', 'image/gif')])
  assert.equal(thumbs(c).length, 3)
  assert.equal(message(c), '')
  await pick(c, [file(c, '4.png')])
  assert.equal(thumbs(c).length, 3)
  assert.equal(message(c), 'A comment can have 3 images at most. Remove one to add another.')
  assert.equal(popoverNode(c).querySelector('.dc-pic-msg')!.getAttribute('role'), 'alert')
  // Taking one off clears the message and makes room.
  click(c.byName('Remove image 3'))
  assert.equal(message(c), '')
  await pick(c, [file(c, '4.png')])
  assert.equal(thumbs(c).length, 3)
})

test('a draft with only pictures is not thrown away by a click outside', async () => {
  const c = await mount()
  newComment(c)
  await pick(c, [file(c, 'a.png')])
  fromPage(c, 'home', { type: 'pin', id: 'c-test2', viewport })
  assert.equal(thumbs(c).length, 1, 'the new comment is still open')
})

const withImages = () => [{ ...makeComment(1, 'pending', 'Make the title bigger'), images: ['c-test1-1.png', 'c-test1-2.jpg'] }, makeComment(2, 'sent', 'Use the brand color')]

test('a saved comment shows its images in the popover and in the thread, read from the worker as data images', async () => {
  const c = await mount(withImages())
  const card = c.$$('.dc-item')[0]!
  assert.equal(card.querySelectorAll('.dc-pic-open').length, 2)
  assert.equal(c.$$('.dc-item')[1]!.querySelectorAll('.dc-pic-open').length, 0)
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  const inPopover = popoverNode(c).querySelectorAll('.dc-pics .dc-pic-open')
  assert.equal(inPopover.length, 2)
  for (const img of [...inPopover, ...card.querySelectorAll('.dc-pic-open')].map((node) => node.querySelector('img')!)) assert.match(img.getAttribute('src')!, /^data:image\/png;base64,/)
  assert.deepEqual(c.fake.called('commentImage').map((call) => call.args).sort(), [['landing', 'c-test1-1.png'], ['landing', 'c-test1-2.jpg']])
  assert.equal(c.fake.called('commentImage').length, 2, 'read once each, however many places show them')
  assert.equal(inPopover[0]!.tagName, 'BUTTON')
  assert.equal(inPopover[0]!.getAttribute('aria-label'), 'View image 1 larger')
})

test('a thumbnail opens the picture larger; Escape closes it and leaves the popover; focus returns', async () => {
  const c = await mount(withImages())
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  const thumb = popoverNode(c).querySelector<HTMLElement>('.dc-pic-open')!
  thumb.focus()
  click(thumb)
  await c.settle(10)
  const box = lightbox(c)!
  const dialog = box.querySelector('[role="dialog"]')!
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  assert.equal(dialog.getAttribute('aria-label'), 'Image')
  assert.match(box.querySelector('img')!.getAttribute('src')!, /^data:image\/png/)
  assert.equal(box.querySelector('img')!.getAttribute('alt'), 'Image 1 of 2 on this comment')
  assert.equal(c.dom.document.activeElement, box.querySelector('button'), 'the close button has focus')
  press(c, box.querySelector('button')!, 'Escape')
  await c.settle(150)
  assert.equal(lightbox(c), null)
  assert.ok(popoverNode(c), 'the popover is still there')
  // The close button and a click on the dimmed area close it too.
  click(thumb)
  await c.settle(10)
  click(lightbox(c)!.querySelector('button')!)
  await c.settle(150)
  assert.equal(lightbox(c), null)
  click(thumb)
  await c.settle(10)
  lightbox(c)!.dispatchEvent(event(c, 'pointerdown'))
  await c.settle(150)
  assert.equal(lightbox(c), null)
})

test('a thumbnail in the thread opens the larger view too', async () => {
  const c = await mount(withImages())
  click(c.$$('.dc-item')[0]!.querySelectorAll<HTMLElement>('.dc-pic-open')[1]!)
  await c.settle(10)
  assert.equal(lightbox(c)!.querySelector('img')!.getAttribute('alt'), 'Image 2 of 2 on this comment')
})

test('an image the worker cannot read says so in place of the thumbnail', async () => {
  const c = await mount([])
  c.fake.state.comments = withImages()
  c.fake.state.version++
  c.fake.failNext('commentImage', new Error('gone'))
  c.handle.refresh(['landing'], false)
  await c.settle(60)
  const broken = c.$$('.dc-item')[0]!.querySelectorAll<HTMLButtonElement>('.dc-pic-broken')
  assert.equal(broken.length, 1)
  assert.equal(broken[0]!.disabled, true)
  assert.equal(broken[0]!.getAttribute('aria-label'), "This image can't be shown. Its file may be missing.")
})

test('editing a saved comment: its images show, one can be taken off and another added, and Save sends both', async () => {
  const c = await mount(withImages())
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  click(c.byName('Edit'))
  await c.settle(30)
  assert.equal(thumbs(c).length, 2)
  click(c.byName('Remove image 1'))
  const added = file(c, 'new.png')
  await pick(c, [added])
  assert.equal(thumbs(c).length, 2)
  click(c.byName('Save'))
  await c.settle()
  const [, id, patch] = c.fake.called('updateComment').at(-1)!.args as [string, string, { body: string; addImages: File[]; removeImages: string[] }]
  assert.equal(id, 'c-test1')
  assert.deepEqual(patch.removeImages, ['c-test1-1.png'])
  assert.deepEqual(patch.addImages, [added])
  assert.equal(popoverNode(c).querySelectorAll('.dc-pics .dc-pic-open').length, 2)
})

test('cancelling an edit leaves the comment\'s images as they were', async () => {
  const c = await mount(withImages())
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  click(c.byName('Edit'))
  await c.settle(30)
  click(c.byName('Remove image 1'))
  click(c.byName('Cancel'))
  await c.settle(30)
  assert.equal(c.fake.called('updateComment').length, 0)
  assert.equal(popoverNode(c).querySelectorAll('.dc-pics .dc-pic-open').length, 2)
  click(c.byName('Edit'))
  await c.settle(30)
  assert.equal(thumbs(c).length, 2, 'no leftover removal')
})

test('a comment that is not sent keeps working with a region and a thread, with images', async () => {
  const base = makeComment(1, 'pending', 'Again')
  const comment = { ...base, images: ['c-test1-1.png'], thread: [{ by: 'agent' as const, text: 'Done', at: 1 }], anchor: { ...base.anchor, region: { x: 1, y: 2, width: 30, height: 40 } } }
  const c = await mount([comment])
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  assert.equal(popoverNode(c).querySelectorAll('.dc-pic-open').length, 1)
  assert.ok(popoverNode(c).querySelector('.dc-exchange'))
})

test('Undo after deleting a comment puts its pictures back with it', async () => {
  const c = await mount(withImages())
  fromPage(c, 'home', { type: 'pin', id: 'c-test1', viewport })
  await c.settle(30)
  click(popoverNode(c).querySelector('[aria-label="Delete"]')!)
  await c.settle(30)
  assert.equal(c.fake.called('deleteComment').length, 1)
  click([...c.root.querySelectorAll('.dc-toast button')].find((b) => b.textContent!.trim() === 'Undo')!)
  await c.settle(30)
  const [, body, , images] = c.fake.called('addComment')[0]!.args as [string, string, unknown, File[]]
  assert.equal(body, 'Make the title bigger')
  assert.deepEqual(images.map((f) => [f.name, f.type]), [['c-test1-1.png', 'image/png'], ['c-test1-2.jpg', 'image/png']])
  assert.ok(images.every((f) => f.size > 0), 'the bytes the worker gave are sent again')
  assert.equal(c.$$('.dc-item').find((item) => item.textContent!.includes('Make the title bigger'))!.querySelectorAll('.dc-pic-open').length, 2)
})

test('an import that left comment images out says how many, after the usual words', async () => {
  const c = await mount()
  c.fake.api.pickZip = async () => new c.dom.win.Blob(['zip']) as unknown as Blob
  c.fake.api.importDesign = async () => ({ slug: 'landing', title: 'Landing', kept: [], droppedImages: 2 })
  click(c.byName('More'))
  click(c.$$('.dc-popup .dc-menu-pick').find((b) => b.textContent!.trim() === 'Import design…')!)
  await c.settle(60)
  assert.equal(c.$('.dc-toast')!.textContent!.trim().startsWith('Imported “Landing”. 2 comment images were left out'), true, c.$('.dc-toast')!.textContent!)
})
