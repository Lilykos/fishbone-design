// Narrow widths: the panel drops what has no room (thumbnails, ages, tiles) and gives the words the line, and the canvas's Send stays on one line.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { css } from './home-css.ts'
import { CANVAS_CSS } from '../editor/styles.ts'
import { design, loadHome, stateOf } from './test-home.ts'

test("a Needs-you row's button keeps its words and its name, and a narrow panel drops the thumbnails, ages and tiles", async () => {
  const home = await loadHome(Window, { designs: [design('onboarding', 'Onboarding flow', 3, stateOf({ unsent: 3 }))], focused: 'w1' })
  const send = home.$('.callout .design .acts .btn') as HTMLButtonElement
  assert.equal(send.textContent, 'Send')
  assert.equal(send.getAttribute('aria-label'), 'Send the comments on Onboarding flow')
  assert.equal(send.title, send.getAttribute('aria-label'), 'and a tooltip')
  const narrow = /@media \(max-width: 259px\) \{([^@]*)\}/.exec(css)![1]!
  assert.ok(/\.design\.mini \.thumb[^{]*\{ display: none; \}/.test(narrow), 'no thumbnails at ~220 px')
  assert.ok(/\.design \.w \{ display: none; \}/.test(narrow), 'no ages')
  assert.ok(/\.tiles/.test(narrow), 'no stat tiles')
})

test('a narrow panel stacks the option cards of the composer', () => {
  assert.match(css, /@media \(max-width: 259px\) \{ \.kinds \{ grid-template-columns: 1fr; \} \}/)
  assert.ok(css.indexOf('@media (max-width: 259px) { .kinds') > css.indexOf('.kinds { display: grid'), 'after the rule it overrides')
})

test('the canvas keeps Send on one line and lets the review line wrap', () => {
  assert.ok(/\.dc-split \.dc-btn:first-child > span \{[^}]*white-space: nowrap/.test(CANVAS_CSS))
  assert.ok(/\.dc-review > span \{[^}]*min-width: 0/.test(CANVAS_CSS), 'the sentence can shrink and wrap')
  assert.ok(/\.dc-review \.dc-btn\.dc-mini \{[^}]*width: auto/.test(CANVAS_CSS), 'the Review button is as wide as its word')
  assert.ok(/\.dc-pane-bar \{[^}]*flex-wrap: wrap/.test(CANVAS_CSS))
})
