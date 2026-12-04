// Narrow widths: a row's button gives the title the line (icon only, still named), and the canvas's Send stays on one line.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { css } from './home-css.ts'
import { CANVAS_CSS } from '../editor/styles.ts'
import { design, loadHome, stateOf } from './test-home.ts'

test("a Needs-you row's button has its words in a span that a narrow panel hides, and keeps its name", async () => {
  const home = await loadHome(Window, { designs: [design('onboarding', 'Onboarding flow', 3, stateOf({ unsent: 3 }))], focused: 'w1' })
  const send = home.$('.design .btn.sm') as HTMLButtonElement
  assert.equal(send.querySelector('.bl')!.textContent, 'Send')
  assert.equal(send.getAttribute('aria-label'), 'Send the comments on Onboarding flow')
  assert.equal(send.title, send.getAttribute('aria-label'), 'the icon has a tooltip')
  assert.ok(/@media \(max-width: 259px\) \{[^@]*\.design > \.btn\.sm \.bl \{ display: none; \}/.test(css), 'the words go at ~220 px')
})

test('the canvas keeps Send on one line and lets the review line wrap', () => {
  assert.ok(/\.dc-split \.dc-btn:first-child > span \{[^}]*white-space: nowrap/.test(CANVAS_CSS))
  assert.ok(/\.dc-review > span \{[^}]*min-width: 0/.test(CANVAS_CSS), 'the sentence can shrink and wrap')
  assert.ok(/\.dc-review \.dc-btn\.dc-mini \{[^}]*width: auto/.test(CANVAS_CSS), 'the Review button is as wide as its word')
  assert.ok(/\.dc-pane-bar \{[^}]*flex-wrap: wrap/.test(CANVAS_CSS))
})
