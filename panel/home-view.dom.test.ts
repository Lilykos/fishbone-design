import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('the view saved in storage is used when the panel opens', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], storage: new Map([['home:view', 'list']]) })
  assert.equal(home.$('.list')!.className, 'list rows')
  assert.deepEqual(home.$$('.views button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.view), ['list'])
})
