// The starters under the brief: Template, Screenshot, URL. One panel is loaded for the whole file (see test-home.ts), so
// these tests run in order, each leaving the composer empty for the next.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { TEMPLATES } from '../shared/starters.ts'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = async () => {
  const home = await (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' }))
  // After a start the panel shows the sent card and the list: + New brings the composer back.
  const shown = (node: Element | null): boolean => !!node && node.isConnected && !(node as HTMLElement).hidden && (!node.parentElement || shown(node.parentElement))
  if (!shown(home.$('.composer'))) {
    home.$('.new')?.click()
    await home.dom.settle(20)
  }
  return home
}
const event = (home: Home, type: string, extra: Record<string, unknown> = {}) => {
  const e = new home.dom.win.Event(type, { bubbles: true, cancelable: true }) as unknown as Event
  for (const [key, value] of Object.entries(extra)) Object.defineProperty(e, key, { value })
  return e
}
const brief = (home: Home) => home.$('#f-brief') as HTMLTextAreaElement
const type = (home: Home, text: string) => {
  brief(home).value = text
  brief(home).dispatchEvent(event(home, 'input'))
}
const create = (home: Home) => home.$('.cta .btn.pri') as HTMLButtonElement
const buttons = (home: Home) => home.$$('.composer .sx-row .sx-btn')
const file = (home: Home, name: string, type: string, size = 10) => new home.dom.win.File([new Uint8Array(size)], name, { type }) as unknown as File
const shotPicker = (home: Home) => home.$('.composer .sx input[type="file"]') as HTMLInputElement
const pick = async (home: Home, picked: File[]) => {
  ;(shotPicker(home) as unknown as { files: File[] }).files = picked
  shotPicker(home).dispatchEvent(event(home, 'change'))
  await home.dom.settle(30)
}
const urlInput = (home: Home) => home.$('.composer .sx-input') as HTMLInputElement
const calls = (home: Home, name: string) => home.requests.filter((r) => r.name === name)

test('a quiet row of three starters sits under the brief, each a button with a name', async () => {
  const home = await panel()
  assert.deepEqual(buttons(home).map((b) => b.textContent), ['Template', 'Screenshot', 'URL'])
  assert.ok(buttons(home).every((b) => b.tagName === 'BUTTON' && (b as HTMLButtonElement).type === 'button'))
  const field = home.$('#f-brief')!.parentElement!
  assert.ok(field.contains(home.$('.composer .sx')), 'inside the brief field, under the box')
  assert.equal(home.$('.composer .sx')!.getAttribute('role'), 'group')
  assert.equal(home.$('.composer .sx')!.getAttribute('aria-label'), 'Start from')
  assert.equal(buttons(home)[0]!.getAttribute('aria-expanded'), 'false')
  assert.equal(buttons(home)[2]!.getAttribute('aria-expanded'), 'false')
})

test('Template opens a list of eight starting points, text only', async () => {
  const home = await panel()
  buttons(home)[0]!.click()
  assert.equal(buttons(home)[0]!.getAttribute('aria-expanded'), 'true')
  const items = home.$$('.composer .sx-item')
  assert.equal(items.length, 8)
  assert.deepEqual(items.map((i) => i.textContent), ['Landing page', 'Dashboard', 'Mobile onboarding', 'Settings page', 'Pricing page', 'Sign-in flow', 'Slide deck', 'Email'])
  assert.equal(TEMPLATES.length, 8)
  assert.ok(home.dom.document.activeElement === items[0], 'the first one has the focus, so the keyboard can go on')
  buttons(home)[0]!.click()
  assert.equal(home.$('.composer .sx-templates')!.hidden, true)
})

test('picking a template fills an empty brief, sets the kind where one fits, and closes the list', async () => {
  const home = await panel()
  type(home, '')
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[3]!.click() // Settings page: a wireframe
  assert.match(brief(home).value, /^A settings page with a list of sections/)
  assert.equal((home.$('input[name="kind"][value="wireframe"]') as HTMLInputElement).checked, true)
  assert.equal(home.$('.composer .sx-templates')!.hidden, true)
  assert.ok(home.dom.document.activeElement === brief(home))
  assert.equal(create(home).disabled, false)
  // A template that fits no kind leaves the chosen one as it is.
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[6]!.click() // Slide deck
  assert.match(brief(home).value, /slide deck of six slides/i)
  assert.equal((home.$('input[name="kind"][value="wireframe"]') as HTMLInputElement).checked, true)
})

test('words the person typed are not replaced without asking; the text a template put there is', async () => {
  const home = await panel()
  type(home, 'My own words about a bakery site')
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[0]!.click()
  const ask = home.$('.composer .sx-ask') as HTMLElement
  assert.equal(ask.hidden, false)
  assert.match(ask.textContent!, /Replace what you wrote with the Landing page template\?/)
  assert.equal(ask.getAttribute('role'), 'group')
  assert.equal(brief(home).value, 'My own words about a bakery site', 'nothing is replaced yet')
  assert.equal(home.dom.document.activeElement!.textContent, 'Replace')
  const [replace, keep] = [...ask.querySelectorAll('button')] as HTMLButtonElement[]
  keep!.click()
  assert.equal(brief(home).value, 'My own words about a bakery site')
  assert.equal(ask.hidden, true)
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[1]!.click()
  home.$('.composer .sx-ask button')!.click()
  void replace
  assert.match(brief(home).value, /^An analytics dashboard/)
  // The template's own text, untouched, is replaced by another template with no question.
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[4]!.click()
  assert.equal(home.$('.composer .sx-ask')!.hidden, true)
  assert.match(brief(home).value, /^A pricing page with three tiers/)
  // Edited by even one letter, it is the person's again.
  type(home, brief(home).value + '!')
  buttons(home)[0]!.click()
  home.$$('.composer .sx-item')[5]!.click()
  assert.equal(home.$('.composer .sx-ask')!.hidden, false)
  home.$$('.composer .sx-ask button')[1]!.click()
})

test('Escape closes the template list and returns to its button', async () => {
  const home = await panel()
  if (home.$('.composer .sx-templates')!.hidden) buttons(home)[0]!.click()
  home.$('.composer .sx-item')!.dispatchEvent(event(home, 'keydown', { key: 'Escape' }))
  assert.equal(home.$('.composer .sx-templates')!.hidden, true)
  assert.ok(home.dom.document.activeElement === buttons(home)[0])
})

test('Screenshot picks a PNG, JPEG or WebP, shows it small with a remove button, and Create works with it alone', async () => {
  const home = await panel()
  type(home, '')
  assert.equal(create(home).disabled, true, 'nothing to start from yet')
  assert.equal(shotPicker(home).accept, 'image/png,image/jpeg,image/webp')
  await pick(home, [file(home, 'checkout.png', 'image/png', 2048)])
  assert.equal(home.$('.composer .sx-shot')!.hidden, false)
  assert.equal(home.$('.composer .sx-shot-name')!.textContent, 'checkout.png')
  assert.equal(home.$('.composer .sx-shot-size')!.textContent, '2 KB')
  const remove = home.$('.composer .sx-x') as HTMLButtonElement
  assert.equal(remove.getAttribute('aria-label'), 'Remove the screenshot')
  assert.equal(remove.tagName, 'BUTTON')
  assert.equal(create(home).disabled, false, 'a screenshot with no words is enough')
  create(home).click()
  await home.dom.settle(60)
  assert.equal(calls(home, 'dc.image.begin').length, 1)
  assert.ok(calls(home, 'dc.image.part').length >= 1)
  assert.deepEqual(calls(home, 'dc.image.commit').map((r) => r.input), [{ ws: 'w1', id: 'up-1' }])
  const start = calls(home, 'dc.start').at(-1)!.input
  assert.equal(start.brief, '')
  assert.equal(start.image, '1766484000000-0123456789ab.png')
  assert.equal(home.$('.composer .sx-shot')!.hidden, true, 'the composer is empty again once it went out')
  assert.match(home.$('.sent q')!.textContent!, /your screenshot/)
})

test('the screenshot is stored only when Create is pressed, and removing it sends nothing', async () => {
  const home = await panel()
  const before = calls(home, 'dc.image.begin').length
  await pick(home, [file(home, 'a.jpg', 'image/jpeg')])
  ;(home.$('.composer .sx-x') as HTMLButtonElement).click()
  assert.equal(home.$('.composer .sx-shot')!.hidden, true)
  assert.ok(home.dom.document.activeElement === buttons(home)[1], 'the focus goes back to the Screenshot button')
  assert.equal(calls(home, 'dc.image.begin').length, before, 'nothing was uploaded')
  assert.equal(create(home).disabled, true)
})

test('a file that is not PNG, JPEG or WebP, is over 8 MB, is empty or comes with others is not taken', async () => {
  const home = await panel()
  await pick(home, [file(home, 'logo.svg', 'image/svg+xml')])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, 'Use a PNG, JPEG or WebP image.')
  assert.equal(home.$('.composer .sx-shot')!.hidden, true)
  await pick(home, [file(home, 'anim.gif', 'image/gif')])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, 'Use a PNG, JPEG or WebP image.')
  await pick(home, [file(home, 'big.png', 'image/png', 8 * 1024 * 1024 + 1)])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, 'That image is over 8 MB. Use a smaller one.')
  await pick(home, [file(home, 'zero.png', 'image/png', 0)])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, 'That image file is empty.')
  await pick(home, [file(home, 'a.png', 'image/png'), file(home, 'b.png', 'image/png')])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, 'Use one image at a time.')
  assert.equal(home.$('.composer .sx-shot')!.hidden, true)
  assert.equal(home.$('.composer .sx > .sx-msg')!.getAttribute('role'), 'alert')
  await pick(home, [file(home, 'ok.png', 'image/png', 8 * 1024 * 1024)])
  assert.equal(home.$('.composer .sx > .sx-msg')!.textContent, '', 'a good file clears the message')
  assert.equal(home.$('.composer .sx-shot')!.hidden, false)
  ;(home.$('.composer .sx-x') as HTMLButtonElement).click()
})

test('an image pasted onto the composer is taken; pasted words still go to the brief', async () => {
  const home = await panel()
  const png = file(home, '', 'image/png', 30)
  const pasted = event(home, 'paste', { clipboardData: { files: [png] } })
  brief(home).dispatchEvent(pasted)
  assert.equal(pasted.defaultPrevented, true)
  assert.equal(home.$('.composer .sx-shot')!.hidden, false)
  assert.equal(home.$('.composer .sx-shot-name')!.textContent, 'Pasted image')
  const words = event(home, 'paste', { clipboardData: { files: [] } })
  brief(home).dispatchEvent(words)
  assert.equal(words.defaultPrevented, false)
  ;(home.$('.composer .sx-x') as HTMLButtonElement).click()
})

test('an image dropped on the composer is taken and does not reach the panel\'s zip drop; a zip still does', async () => {
  const home = await panel()
  const dropped = event(home, 'drop', { dataTransfer: { files: [file(home, 'shot.webp', 'image/webp')], types: ['Files'] } })
  home.$('.composer')!.dispatchEvent(dropped)
  assert.equal(dropped.defaultPrevented, true)
  assert.equal(home.$('.composer .sx-shot-name')!.textContent, 'shot.webp')
  assert.equal(home.$('.sent, .error')?.textContent?.includes('Drop a .zip') ?? false, false)
  ;(home.$('.composer .sx-x') as HTMLButtonElement).click()
  const before = calls(home, 'dc.import.begin').length
  home.$('.composer')!.dispatchEvent(event(home, 'drop', { dataTransfer: { files: [file(home, 'design.zip', 'application/zip')], types: ['Files'] } }))
  await home.dom.settle(60)
  assert.equal(calls(home, 'dc.import.begin').length, before + 1, 'a zip is still an import')
  assert.equal(home.$('.composer .sx-shot')!.hidden, true)
})

test('URL shows a one-line field, and says why an address cannot be used', async () => {
  const home = await panel()
  type(home, 'Something')
  const button = buttons(home)[2]!
  button.click()
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  assert.ok(home.dom.document.activeElement === urlInput(home))
  const label = home.$('.composer .sx-label') as HTMLLabelElement
  assert.equal(label.htmlFor, urlInput(home).id)
  assert.equal(label.textContent, 'Web address')
  const message = () => home.$('.composer .sx-url .sx-msg')!.textContent
  const enter = (text: string) => {
    urlInput(home).value = text
    urlInput(home).dispatchEvent(event(home, 'input'))
    urlInput(home).dispatchEvent(event(home, 'blur'))
  }
  const cases: Array<[string, string]> = [
    ['example.com', 'Enter a full web address, like https://example.com.'],
    ['ftp://example.com/a', 'Only http and https addresses work.'],
    ['javascript:alert(1)', 'Only http and https addresses work.'],
    ['https://me:secret@example.com/', 'Leave the user name and password out of the address.'],
    ['https://example.com/a b', 'An address is one line, with no spaces.'],
    ['https://example.com/' + 'x'.repeat(2000), 'That address is over 2000 characters.'],
  ]
  for (const [text, problem] of cases) {
    enter(text)
    assert.equal(message(), problem, text.slice(0, 30))
    assert.equal(urlInput(home).getAttribute('aria-invalid'), 'true')
  }
  assert.equal(urlInput(home).getAttribute('aria-describedby'), home.$('.composer .sx-url .sx-msg')!.id)
  // Create with a bad address sends nothing and goes back to the field.
  const before = calls(home, 'dc.start').length
  enter('example.com')
  create(home).click()
  await home.dom.settle(30)
  assert.equal(calls(home, 'dc.start').length, before)
  assert.ok(home.dom.document.activeElement === urlInput(home))
  // A good one clears the message; an empty field is no address at all.
  enter('https://example.com/pricing')
  assert.equal(message(), '')
  assert.equal(urlInput(home).getAttribute('aria-invalid'), 'false')
  enter('')
  assert.equal(message(), '')
})

test('a good address goes with Create, and is enough without words', async () => {
  const home = await panel()
  type(home, '')
  urlInput(home).value = '  https://example.com/pricing  '
  urlInput(home).dispatchEvent(event(home, 'input'))
  assert.equal(create(home).disabled, false)
  create(home).click()
  await home.dom.settle(60)
  const start = calls(home, 'dc.start').at(-1)!.input
  assert.equal(start.url, 'https://example.com/pricing')
  assert.equal(start.brief, '')
  assert.equal(urlInput(home).value, '', 'the field is empty again once it went out')
  assert.match(home.$('.sent q')!.textContent!, /example\.com\/pricing/)
})

test('a screenshot, an address and words go together', async () => {
  const home = await panel()
  type(home, 'Calmer, with more air')
  await pick(home, [file(home, 'now.png', 'image/png')])
  buttons(home)[2]!.click()
  urlInput(home).value = 'https://example.com/'
  urlInput(home).dispatchEvent(event(home, 'input'))
  create(home).click()
  await home.dom.settle(60)
  const start = calls(home, 'dc.start').at(-1)!.input
  assert.equal(start.brief, 'Calmer, with more air')
  assert.equal(start.url, 'https://example.com/')
  assert.equal(start.image, '1766484000000-0123456789ab.png')
})

test('a start that fails keeps the words, the screenshot and the address, and removes the stored image', async () => {
  const home = await panel()
  type(home, 'Calmer')
  await pick(home, [file(home, 'now.png', 'image/png')])
  home.state.failing.push('dc.start')
  create(home).click()
  await home.dom.settle(60)
  assert.equal(brief(home).value, 'Calmer')
  assert.equal(home.$('.composer .sx-shot')!.hidden, false, 'Create can be pressed again')
  assert.deepEqual(calls(home, 'dc.image.discard').at(-1)!.input, { ws: 'w1', image: '1766484000000-0123456789ab.png' })
  assert.ok(home.$('.composer .error')!.textContent)
  home.state.failing.pop()
  ;(home.$('.composer .sx-x') as HTMLButtonElement).click()
})

test('the starters\' buttons all have a visible label and the group a name, for the keyboard and for screen readers', async () => {
  const home = await panel()
  for (const b of home.$$('.composer .sx button')) {
    assert.ok(b.textContent!.trim() !== '' || b.getAttribute('aria-label'), 'a button without a name')
  }
  assert.ok(urlInput(home).id, 'the field has an id its label points at')
})
