// The settings menu under the gear: it shows the settings, writes them through settings.set, and works from the
// keyboard. One panel is loaded for the whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' }))
const gear = (home: Home) => home.$('.top .ib') as HTMLButtonElement
const menu = (home: Home) => home.$('.menu') as HTMLElement
const items = (home: Home) => home.$$('.menu [role^="menuitem"]')
const named = (home: Home, text: string) => items(home).find((item) => item.textContent!.startsWith(text))!
const key = (home: Home, node: Element, name: string) => node.dispatchEvent(new home.dom.win.KeyboardEvent('keydown', { key: name, bubbles: true }) as unknown as Event)

test('the gear opens the menu with the settings, and says where else they are', async () => {
  const home = await panel()
  assert.equal(home.$('.menu')!.parentElement!.hidden, true, 'closed at first')
  gear(home).click()
  assert.equal(home.$('.menu')!.parentElement!.hidden, false)
  assert.equal(gear(home).getAttribute('aria-expanded'), 'true')
  assert.deepEqual(home.$$('.menu h3').map((h) => h.textContent), ['New designs', 'Review', 'Notify me when Claude', 'This list'])
  assert.equal(named(home, 'Drawn by').querySelector('.r')!.textContent, 'Claude')
  assert.equal(named(home, 'Start as').querySelector('.r')!.textContent, 'High fidelity')
  assert.equal(named(home, 'Open the canvas on create').getAttribute('aria-checked'), 'true')
  assert.equal(named(home, 'Show designs as a grid').getAttribute('aria-checked'), 'false')
  assert.equal(home.$('.mfoot')!.textContent, 'Also in Orca Settings › Plugins › fishbone Design')
})

test('the first row has focus, and the arrow keys move through the rows', async () => {
  const home = await panel()
  assert.equal(home.dom.document.activeElement, items(home)[0])
  key(home, menu(home), 'ArrowDown')
  assert.equal(home.dom.document.activeElement, items(home)[1])
  key(home, menu(home), 'ArrowUp')
  key(home, menu(home), 'ArrowUp')
  assert.equal(home.dom.document.activeElement, items(home).at(-1), 'it wraps')
})

test('a check writes its setting, and the menu shows the new value', async () => {
  const home = await panel()
  named(home, 'Open the canvas on create').click()
  assert.deepEqual(home.settingWrites, [['openCanvasOnCreate', false]])
  assert.equal(named(home, 'Open the canvas on create').getAttribute('aria-checked'), 'false')
  named(home, 'Show designs as a grid').click()
  assert.deepEqual(home.settingWrites.at(-1), ['designsList', 'grid'])
  assert.equal(home.$$('section[aria-label="Designs"] .grid').length, 1, 'the list follows')
  named(home, 'Show designs as a grid').click()
  named(home, 'Open the canvas on create').click()
})

test('Drawn by and Start as open their choices in place', async () => {
  const home = await panel()
  named(home, 'Drawn by').click()
  assert.equal(named(home, 'Drawn by').getAttribute('aria-expanded'), 'true')
  assert.deepEqual(home.$$('.menu .opt').map((o) => o.textContent), ['Claude', 'Codex', 'Ask each time'])
  named(home, 'Codex').click()
  assert.deepEqual(home.settingWrites.at(-1), ['defaultAgent', 'codex'])
  assert.equal(named(home, 'Drawn by').querySelector('.r')!.textContent, 'Codex')
  assert.equal(home.$$('.menu h3')[2]!.textContent, 'Notify me when Codex')
  named(home, 'Drawn by').click()
  assert.equal(home.$$('.menu .opt').length, 0)
  named(home, 'Start as').click()
  assert.deepEqual(home.$$('.menu .opt').map((o) => o.textContent), ['Wireframe', 'High fidelity', 'Agent decides'])
  named(home, 'Wireframe').click()
  assert.deepEqual(home.settingWrites.at(-1), ['startKind', 'wireframe'])
  named(home, 'Start as').click()
})

test('the pin colour is a row with its value that opens four choices, one checked', async () => {
  const home = await panel()
  assert.equal(named(home, 'Pin colour').querySelector('.r')!.textContent, 'Terracotta')
  named(home, 'Pin colour').click()
  const options = () => home.$$('.menu .opt').filter((o) => o.querySelector('.dot'))
  assert.deepEqual(options().map((o) => o.textContent), ['Terracotta', 'Magenta', 'Violet', 'Teal'])
  assert.deepEqual(options().map((o) => o.getAttribute('aria-checked')), ['true', 'false', 'false', 'false'])
  options()[2]!.click()
  assert.deepEqual(home.settingWrites.at(-1), ['pinColor', 'violet'])
  assert.deepEqual(options().map((o) => o.getAttribute('aria-checked')), ['false', 'false', 'true', 'false'])
  assert.equal(named(home, 'Pin colour').querySelector('.r')!.textContent, 'Violet')
  named(home, 'Pin colour').click()
})

test('Escape closes the menu and puts focus back on the gear; so does a click outside', async () => {
  const home = await panel()
  key(home, menu(home), 'Escape')
  assert.equal(menu(home).parentElement!.hidden, true)
  assert.equal(gear(home).getAttribute('aria-expanded'), 'false')
  assert.equal(home.dom.document.activeElement, gear(home))
  gear(home).click()
  assert.equal(menu(home).parentElement!.hidden, false)
  home.$('.dim')!.click()
  assert.equal(menu(home).parentElement!.hidden, true)
})

test('a change made in Orca Settings shows in the open menu', async () => {
  const home = await panel()
  gear(home).click()
  await home.setSetting('showOtherWorkspaces', false)
  assert.equal(named(home, 'Show other workspaces').getAttribute('aria-checked'), 'false')
  key(home, menu(home), 'Escape')
})

test('opened with the mouse, the menu still takes focus and the keys work wherever focus is in the frame', async () => {
  const home = await panel()
  gear(home).click()
  assert.equal(home.dom.document.activeElement, items(home)[0], 'focus moved in')
  // Focus slipped out (the frame had not taken it yet): the keys still reach the menu, from the document.
  ;(home.dom.document.activeElement as HTMLElement).blur()
  key(home, home.dom.document.body, 'ArrowDown')
  assert.equal(home.dom.document.activeElement, items(home)[0])
  key(home, home.dom.document.body, 'End')
  assert.equal(home.dom.document.activeElement, items(home).at(-1))
  key(home, home.dom.document.body, 'Home')
  assert.equal(home.dom.document.activeElement, items(home)[0])
  ;(home.dom.document.activeElement as HTMLElement).blur()
  key(home, home.dom.document.body, 'ArrowUp')
  assert.equal(home.dom.document.activeElement, items(home).at(-1), 'Up from nowhere starts at the last row')
  ;(home.dom.document.activeElement as HTMLElement).blur()
  key(home, home.dom.document.body, 'Escape')
  assert.equal(menu(home).parentElement!.hidden, true)
  assert.equal(home.dom.document.activeElement, gear(home))
  // Closed: the keys are the page's again.
  key(home, home.dom.document.body, 'ArrowDown')
  assert.equal(home.dom.document.activeElement, gear(home))
})

test('a focused row shows a ring, whether or not the browser calls the focus "visible"; the menu is opaque with radius 8', async () => {
  const { css: homeCss } = await import('./home-css.ts')
  assert.ok(/\.mi:focus \{[^}]*outline: 2px solid Highlight/.test(homeCss), 'row ring')
  assert.ok(/\.menu \{[^}]*border-radius: 8px; background: var\(--fb-menu-bg\)/.test(homeCss), 'radius 8 and no see-through')
  // A surface colour that is a little see-through must not show the button under the menu: the card colour is layered until it cannot.
  const layers = /--fb-menu-bg: ([^;]*);/.exec(homeCss)![1]!
  assert.ok((layers.match(/linear-gradient\(var\(--fb-surface-1\), var\(--fb-surface-1\)\)/g) ?? []).length >= 4, 'the card colour is stacked')
  assert.ok(layers.endsWith('var(--fb-bg)'), 'on the background colour, ending in a plain colour')
})
