// C9: a design whose comments.json or tweaks.json can't be read is a row that says so, with what to do,
// never a clean design with no comments. One panel for the whole file (see test-home.ts).
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { t } from '../editor/i18n.ts'
import { design, loadHome, stateOf, type Home } from './test-home.ts'

let loaded: Promise<Home> | undefined
const panel = () => (loaded ??= loadHome(Window, { designs: [design('landing', 'Landing page'), design('checkout', 'Checkout flow')] }))
const needsRows = (home: Home) => home.$$('section[aria-label="Needs you"] .design')
const allRows = (home: Home) => home.$$('section[aria-label="Designs"] .design').filter((row) => !row.closest('.others'))
const commentsBroken = { file: 'comments.json' as const, detail: 'broken/comments.json: Unexpected end of JSON input' }

test('C9: unreadable comments put the design in Needs you, saying why and what to do, with Open as its action', async () => {
  const home = await panel()
  // The worker's count of open comments is not to be trusted when the file failed: 2 here, and never shown.
  home.state.designs = [{ ...design('broken', 'Broken comments', 2), storageError: commentsBroken }, ...home.state.designs]
  await home.changed()
  const row = needsRows(home).find((r) => r.querySelector('.t')!.textContent === 'Broken comments')
  assert.ok(row, 'the design waits for the person')
  assert.equal(row!.querySelector('.s')!.textContent, t('panelCommentsUnreadable'))
  const acts = [...row!.querySelectorAll('.acts .btn')].map((b) => b.textContent)
  assert.deepEqual(acts, ['Open'])
})

test('C9: in Designs its pill says the comments can\'t be read, and no count of comments is claimed', async () => {
  const home = await panel()
  const row = allRows(home).find((r) => r.querySelector('.t')!.textContent === 'Broken comments')!
  assert.equal(row.querySelector('.pill')!.textContent, t('panelState_commentsUnreadable'))
  assert.ok(row.querySelector('.s')!.textContent!.includes(t('panelCommentsUnreadable')))
  assert.equal(row.title, commentsBroken.detail)
  assert.ok(!/\d+ open comment/.test(row.querySelector('.open')!.getAttribute('aria-label')!), row.querySelector('.open')!.getAttribute('aria-label')!)
  assert.ok(!/\d+ open comment/.test(row.textContent!), row.textContent!)
})

test('C9: unreadable tweaks say so too, and a design being drawn is left to the agent', async () => {
  const home = await panel()
  home.state.designs = [
    { ...design('tweaky', 'Broken tweaks'), storageError: { file: 'tweaks.json', detail: 'tweaky/tweaks.json: bad' } },
    { ...design('drawn', 'Being drawn', 0, stateOf({}, true)), storageError: commentsBroken },
    ...home.state.designs.filter((d) => d.slug !== 'broken'),
  ]
  await home.changed()
  const row = needsRows(home).find((r) => r.querySelector('.t')!.textContent === 'Broken tweaks')!
  assert.equal(row.querySelector('.s')!.textContent, t('panelTweaksUnreadable'))
  assert.ok(!needsRows(home).some((r) => r.querySelector('.t')!.textContent === 'Being drawn'), 'its agent is writing it right now')
})
