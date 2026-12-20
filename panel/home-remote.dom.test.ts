// A workspace on another host (SSH, runtime) is listed in the picker as remote. Its designs are not read or changed from this
// machine, so choosing it says designs on remote workspaces aren't supported yet, with no list, first run or New design (#72).
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

const fire = (home: { dom: { win: any } }, node: Element, type: string) => node.dispatchEvent(new home.dom.win.Event(type, { bubbles: true }) as unknown as Event)

test('a workspace on another host is listed as remote, and choosing it says designs there are not supported yet', async () => {
  const home = await loadHome(Window, {
    workspaces: [
      { ws: 'w1', name: 'main', project: 'Shop' },
      { ws: 'r1', name: 'box', project: 'Shop', remote: true },
    ],
    designs: [design('a', 'A')],
    focused: 'w1',
  })
  const picker = home.$('#f-ws') as HTMLSelectElement
  assert.match(picker.options[2]!.text, /^Shop · box \(remote\)$/, 'the picker lists it, marked remote')
  picker.value = 'r1'
  fire(home, picker, 'change')
  assert.equal(home.$('.remotenote')!.hidden, false)
  assert.equal(home.$('.remotenote')!.textContent, "Designs on remote workspaces aren't supported yet.")
  assert.equal(home.$('.new')!.hidden, true, 'no New design there')
  assert.equal(home.$('.firstrun')!.hidden, true, 'no first run there')
  assert.equal(home.$('.bannerhost')!.hidden, true)
  assert.equal(home.$('.headline')!.hidden, true)
  const shown = () => home.$$('section[aria-label="Designs"] .design').filter((row) => !row.closest('[hidden]'))
  assert.equal(shown().length, 0, 'no designs of this machine are shown')
  assert.equal(home.requests.filter((r) => r.name === 'dc.watch' && r.input.ws === 'r1').length, 0, 'the panel does not watch its folder')
  picker.value = 'w1'
  fire(home, picker, 'change')
  assert.equal(home.$('.remotenote')!.hidden, true)
  assert.equal(home.$('.new')!.hidden, false)
  assert.equal(shown().length, 1, 'the local designs come back')
  // A zip dropped on the panel while the remote workspace is chosen is not sent to the worker: the panel says why.
  picker.value = 'r1'
  fire(home, picker, 'change')
  const drop = new home.dom.win.Event('drop', { bubbles: true }) as any
  drop.dataTransfer = { files: [{ name: 'design.zip' }], types: ['Files'] }
  home.dom.document.body.dispatchEvent(drop)
  assert.equal(home.$('.error')!.textContent, "Designs on remote workspaces aren't supported yet.")
  assert.equal(home.requests.filter((r) => r.name.startsWith('dc.import')).length, 0, 'nothing is sent to the worker')
})
