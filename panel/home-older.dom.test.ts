// A workspace with designs in fishbone-design/ and an older canvas folder that still has designs: the Designs card says so.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome, WORKSPACES, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, {
  designs: [design('landing', 'Landing page')],
  workspaces: [{ ...WORKSPACES[0]!, olderCanvas: { folder: 'design', designs: 2 } }, WORKSPACES[1]!],
  focused: 'w1',
}))
const note = (home: Home) => home.$('.designs .older')

test('the Designs card says how many designs are still in the older folder', async () => {
  const home = await panel()
  assert.equal(note(home)?.hidden, false)
  assert.equal(note(home)!.textContent, '2 designs are still in design/. Move them into fishbone-design/ to see them here.')
})

test('one design in the older folder is said in the singular, and a workspace without one says nothing', async () => {
  const home = await panel()
  home.state.workspaces = [{ ...WORKSPACES[0]!, olderCanvas: { folder: 'orcanvas', designs: 1 } }, WORKSPACES[1]!]
  await home.changed()
  assert.equal(note(home)!.textContent, '1 design is still in orcanvas/. Move it into fishbone-design/ to see it here.')
  home.state.workspaces = WORKSPACES
  await home.changed()
  assert.ok(!note(home) || note(home)!.hidden)
})
