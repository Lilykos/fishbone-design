// S3: a design's thumbnail in the panel is drawn, never run: an empty sandbox and the preview policy, without the canvas runtime.
// One panel per file (see test-home.ts), so this file loads it once.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { intersectAll } from '../editor/test-dom.ts'
import { PREVIEW_CSP } from '../editor/runtime.ts'
import { design, loadHome } from './test-home.ts'

const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1' })

test('S3: a thumbnail that scrolls into view draws its cover in a frame where no script runs', async () => {
  intersectAll()
  await home.dom.settle(20)
  const frame = home.$('.design .thumb iframe') as HTMLIFrameElement | null
  assert.ok(frame, 'the cover is drawn')
  assert.equal(frame.getAttribute('sandbox'), '', 'an empty sandbox: no script, no forms, no navigation of the panel')
  const doc = frame.getAttribute('srcdoc') ?? ''
  assert.ok(doc.includes(PREVIEW_CSP), 'the preview policy, which allows no script')
  assert.ok(!doc.includes('design-canvas/1'), 'no canvas runtime')
  assert.ok(doc.indexOf(PREVIEW_CSP) < doc.indexOf('<script>parent'), 'the policy comes before the page\'s own script')
})

test('T28: a thumbnail in the panel is a titled frame, so a screen reader can tell which design it shows', async () => {
  intersectAll()
  await home.dom.settle(20)
  const frame = home.$('.design .thumb iframe') as HTMLIFrameElement | null
  assert.equal(frame?.getAttribute('title'), 'Preview of Landing page')
})
