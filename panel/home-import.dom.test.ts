// Importing a design's zip from the panel's file picker: after each import the picker is emptied, so picking the same zip
// again is a pick the input reports (a change event only comes when the input's value changes). One panel is loaded for the
// whole file (see test-home.ts), so these tests run in order.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, type Home } from './test-home.ts'

let loaded: Home | undefined

const fire = (home: Home, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)
const pick = (home: Home, picker: HTMLInputElement, name: string) => {
  // The browser's file list for the input; the change event is what the browser sends when a file is picked.
  ;(picker as unknown as { files: unknown[] }).files = [new home.dom.win.File(['zip'], name)]
  fire(home, picker, 'change')
}

test('after an import the picker is emptied, so the same zip can be picked and imported again', async () => {
  const home = (loaded = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' }))
  const picker = home.$('input[type="file"][accept*="zip"]') as HTMLInputElement
  pick(home, picker, 'landing.zip')
  await home.dom.settle(50)
  assert.equal(home.requests.filter((r) => r.name === 'dc.import.begin').length, 1, 'the zip is imported')
  assert.equal(picker.value, '', 'the picker is emptied once the import is done')
  pick(home, picker, 'landing.zip')
  await home.dom.settle(50)
  assert.equal(home.requests.filter((r) => r.name === 'dc.import.begin').length, 2, 'the same zip is imported again')
  assert.equal(picker.value, '')
})

test('an import that left comment images out says how many', async () => {
  // The panel loaded by the test above; this import answers with one image left out.
  const home = loaded!
  home.state.imported = { slug: 'landing', title: 'Landing page', kept: [], droppedImages: 1 }
  const picker = home.$('input[type="file"][accept*="zip"]') as HTMLInputElement
  pick(home, picker, 'landing.zip')
  await home.dom.settle(50)
  assert.equal(home.$('[role="status"]')!.textContent, 'Imported “Landing page”. 1 comment image was left out: it isn\'t a PNG, JPEG, WebP or GIF image under 5 MB.')
})
