// The new-design card's starters (Template, Screenshot, URL) on the canvas: the same row as the panel's composer, fed to api.startDesign.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { createApi } from './api.ts'
import { mountFake, press, type Mounted, type as typeInto, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})
const card = async () => {
  m = await mountFake(Window)
  m.handle.startNew()
  await m.settle(20)
  return m
}
const event = (c: Mounted, type: string, extra: Record<string, unknown> = {}) => {
  const e = new c.dom.win.Event(type, { bubbles: true, cancelable: true }) as unknown as Event
  for (const [key, value] of Object.entries(extra)) Object.defineProperty(e, key, { value })
  return e
}
const area = (c: Mounted) => c.$('[data-testid="design-canvas-new"] textarea') as HTMLTextAreaElement
const starters = (c: Mounted) => c.$$('[data-testid="design-canvas-new"] .sx-row .sx-btn')
const submit = (c: Mounted) => c.$$('[data-testid="design-canvas-new"] .dc-row button').at(-1) as HTMLButtonElement
const file = (c: Mounted, name: string, type: string, size = 10) => new c.dom.win.File([new Uint8Array(size)], name, { type }) as unknown as File
const picker = (c: Mounted) => c.$('[data-testid="design-canvas-new"] .sx input[type="file"]') as HTMLInputElement
const url = (c: Mounted) => c.$('[data-testid="design-canvas-new"] .sx-input') as HTMLInputElement
async function pickImage(c: Mounted, picked: File[]) {
  ;(picker(c) as unknown as { files: File[] }).files = picked
  picker(c).dispatchEvent(event(c, 'change'))
  await c.settle(30)
}

test('the new-design card has the three starters under the brief, with names', async () => {
  const c = await card()
  assert.deepEqual(starters(c).map((b) => b.textContent), ['Template', 'Screenshot', 'URL'])
  const order = [...c.$('[data-testid="design-canvas-new"]')!.children].map((node) => node.className)
  assert.ok(order.indexOf('dc-textarea') < order.indexOf('sx'), 'under the brief')
  assert.ok(order.indexOf('sx') < order.indexOf('dc-row'), 'above Start')
})

test('a template fills the brief and sets the kind; typed words are asked about first', async () => {
  const c = await card()
  starters(c)[0]!.click()
  const items = c.$$('[data-testid="design-canvas-new"] .sx-item')
  assert.equal(items.length, 8)
  items[3]!.click() // Settings page: wireframe
  assert.match(area(c).value, /^A settings page with a list of sections/)
  const kinds = c.$$('[data-testid="design-canvas-new"] .dc-seg button')
  assert.equal(kinds.find((b) => b.getAttribute('aria-pressed') === 'true')!.textContent, 'Wireframe')
  assert.equal(area(c).placeholder, 'Checkout flow, mobile, 4 screens')
  assert.equal(submit(c).disabled, false)
  typeInto(c, area(c), 'My own words')
  starters(c)[0]!.click()
  c.$$('[data-testid="design-canvas-new"] .sx-item')[0]!.click()
  const ask = c.$('[data-testid="design-canvas-new"] .sx-ask') as HTMLElement
  assert.equal(ask.hidden, false)
  assert.equal(area(c).value, 'My own words')
  c.$$('[data-testid="design-canvas-new"] .sx-ask button')[0]!.click()
  assert.match(area(c).value, /^A landing page for a product/)
})

test('Escape in the template list closes the list, not the dialog', async () => {
  const c = await card()
  starters(c)[0]!.click()
  c.$('[data-testid="design-canvas-new"] .sx-item')!.dispatchEvent(event(c, 'keydown', { key: 'Escape' }))
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-templates')!.hidden, true)
  assert.ok(c.$('[data-testid="design-canvas-new"]'), 'the dialog stays')
  press(c, c.$('[data-testid="design-canvas-new"] .sx-btn')!, 'Escape')
  await c.settle(250)
  assert.ok(!c.$('[data-testid="design-canvas-new"]'), 'a second Escape closes it, as before')
})

test('Start works with only a screenshot, and hands the file over', async () => {
  const c = await card()
  assert.equal(submit(c).disabled, true)
  const png = file(c, 'shop.png', 'image/png', 4096)
  await pickImage(c, [png])
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-shot-name')!.textContent, 'shop.png')
  const remove = c.$('[data-testid="design-canvas-new"] .sx-x') as HTMLButtonElement
  assert.equal(remove.getAttribute('aria-label'), 'Remove the screenshot')
  assert.equal(submit(c).disabled, false)
  submit(c).click()
  await c.settle(30)
  const [brief, , source] = c.fake.called('startDesign')[0]!.args as [string, unknown, { image: File }]
  assert.equal(brief, '')
  assert.ok(source.image === png)
})

test('removing the screenshot puts Start back to needing words', async () => {
  const c = await card()
  await pickImage(c, [file(c, 'a.webp', 'image/webp')])
  ;(c.$('[data-testid="design-canvas-new"] .sx-x') as HTMLButtonElement).click()
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-shot')!.hidden, true)
  assert.equal(submit(c).disabled, true)
})

test('a wrong file, a big one or several are said, and none is attached', async () => {
  const c = await card()
  const say = () => c.$('[data-testid="design-canvas-new"] .sx > .sx-msg')!.textContent
  await pickImage(c, [file(c, 'x.svg', 'image/svg+xml')])
  assert.equal(say(), 'Use a PNG, JPEG or WebP image.')
  await pickImage(c, [file(c, 'x.png', 'image/png', 8 * 1024 * 1024 + 1)])
  assert.equal(say(), 'That image is over 8 MB. Use a smaller one.')
  await pickImage(c, [file(c, 'a.png', 'image/png'), file(c, 'b.png', 'image/png')])
  assert.equal(say(), 'Use one image at a time.')
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-shot')!.hidden, true)
})

test('an image pasted or dropped on the card is taken', async () => {
  const c = await card()
  const pasted = event(c, 'paste', { clipboardData: { files: [file(c, '', 'image/png')] } })
  area(c).dispatchEvent(pasted)
  assert.equal(pasted.defaultPrevented, true)
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-shot-name')!.textContent, 'Pasted image')
  ;(c.$('[data-testid="design-canvas-new"] .sx-x') as HTMLButtonElement).click()
  c.$('[data-testid="design-canvas-new"]')!.dispatchEvent(event(c, 'drop', { dataTransfer: { files: [file(c, 'd.jpg', 'image/jpeg')], types: ['Files'] } }))
  assert.equal(c.$('[data-testid="design-canvas-new"] .sx-shot-name')!.textContent, 'd.jpg')
})

test('URL: a field that says what is wrong, and Start with a bad address sends nothing', async () => {
  const c = await card()
  typeInto(c, area(c), 'A tea shop')
  starters(c)[2]!.click()
  const message = () => c.$('[data-testid="design-canvas-new"] .sx-url .sx-msg')!.textContent
  for (const [text, problem] of [
    ['example.com', 'Enter a full web address, like https://example.com.'],
    ['file:///etc/passwd', 'Only http and https addresses work.'],
    ['https://a:b@example.com', 'Leave the user name and password out of the address.'],
    ['https://example.com/a\u2028b', 'An address is one line, with no spaces.'],
    ['https://example.com/' + 'x'.repeat(2000), 'That address is over 2000 characters.'],
  ] as const) {
    url(c).value = text
    url(c).dispatchEvent(event(c, 'input'))
    url(c).dispatchEvent(event(c, 'blur'))
    assert.equal(message(), problem)
  }
  submit(c).click()
  await c.settle(30)
  assert.equal(c.fake.called('startDesign').length, 0)
  assert.ok(c.dom.document.activeElement === url(c))
  url(c).value = 'https://example.com/shop'
  url(c).dispatchEvent(event(c, 'input'))
  assert.equal(message(), '')
  submit(c).click()
  await c.settle(30)
  assert.deepEqual(c.fake.called('startDesign')[0]!.args, ['A tea shop', 'prototype', { url: 'https://example.com/shop' }])
})

test('the URL field does not pass its keys to the canvas shortcuts', async () => {
  const c = await card()
  starters(c)[2]!.click()
  let reached = false
  c.root.addEventListener('keydown', () => (reached = true))
  url(c).dispatchEvent(event(c, 'keydown', { key: 'c' }))
  assert.equal(reached, false)
})

// ---- api.startDesign ----

test('startDesign stores the screenshot in parts, names it in the request and hands the sheet its name', async () => {
  const seen: Array<[string, any]> = []
  const asked: any[] = []
  const api = createApi('w1', async (name, input) => {
    seen.push([name, input])
    if (name === 'dc.image.begin') return { id: 'u1' }
    if (name === 'dc.image.commit') return { image: '1766484000000-0123456789ab.png', bytes: 5 }
    return {}
  }, { confirm: async (req) => (asked.push(req), true) })
  const big = new Window().document.defaultView!
  const png = new big.File([new Uint8Array(400_000)], 's.png', { type: 'image/png' }) as unknown as File
  await api.startDesign('', 'wireframe', { image: png, url: 'https://example.com/' })
  const names = seen.map(([name]) => name)
  assert.deepEqual(names.slice(0, 2), ['dc.init', 'dc.image.begin'])
  assert.ok(names.filter((n) => n === 'dc.image.part').length >= 3, 'a 400 KB image goes in several parts')
  assert.ok(seen.filter(([n]) => n === 'dc.image.part').every(([, i]) => i.part.length <= 262_144 && i.id === 'u1'))
  assert.equal(asked[0].image, '1766484000000-0123456789ab.png')
  assert.equal(asked[0].url, 'https://example.com/')
  assert.equal(asked[0].brief, '')
  assert.match(asked[0].text, /fishbone-design\/\.briefs\/1766484000000-0123456789ab\.png/)
  assert.match(asked[0].text, /Start from this web page: https:\/\/example\.com\//)
  assert.ok(asked[0].summary, 'the sheet has something to show for an empty brief')
})

test('a send sheet that is cancelled removes the stored screenshot', async () => {
  const seen: Array<[string, any]> = []
  const api = createApi('w1', async (name, input) => {
    seen.push([name, input])
    if (name === 'dc.image.begin') return { id: 'u1' }
    if (name === 'dc.image.commit') return { image: '1766484000000-0123456789ab.png', bytes: 5 }
    return {}
  }, { confirm: async () => false })
  const png = new (new Window().document.defaultView!).File([new Uint8Array(10)], 's.png', { type: 'image/png' }) as unknown as File
  await assert.rejects(api.startDesign('x', undefined, { image: png }), (e: any) => e.cancelled === true)
  assert.deepEqual(seen.at(-1), ['dc.image.discard', { ws: 'w1', image: '1766484000000-0123456789ab.png' }])
})

test('without a screenshot nothing is stored, and the request is what it was', async () => {
  const seen: string[] = []
  const asked: any[] = []
  const api = createApi('w1', async (name) => (seen.push(name), {}), { confirm: async (req) => (asked.push(req), true) })
  await api.startDesign('A pricing page', 'wireframe')
  assert.deepEqual(seen, ['dc.init'])
  assert.equal(asked[0].image, undefined)
  assert.ok(!/briefs|web page/.test(asked[0].text))
})
