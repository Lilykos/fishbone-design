// C9: a comments.json or tweaks.json that can't be read shows as an error on the canvas, with what to do,
// never as "No comments yet" or as the default tweak values. The real canvas over the fake API.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { t } from './i18n.ts'
import { mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

/** The canvas; `extra.value` is added to what dc.design answers from the next load on (null: nothing). */
async function mountWith(extra: { value: Record<string, unknown> | null }, overrides: Parameters<typeof mountFake>[1] = {}): Promise<Mounted> {
  const c = (m = await mountFake(Window, overrides))
  const base = c.fake.api.getDesign
  c.fake.api.getDesign = async (slug) => ({ ...(await base(slug)), ...(extra.value ?? {}) })
  await reload(c)
  return c
}

/** The design is read again, as after a change on disk. */
async function reload(c: Mounted): Promise<void> {
  c.fake.state.version++
  c.handle.refresh(['landing'], true)
  await c.settle(20)
}

const commentsBroken = { comments: [], commentsError: 'landing/comments.json: Unexpected end of JSON input' }
const banner = (c: Mounted) => c.$('.dc-banner-text')?.textContent ?? ''
const sideText = (c: Mounted) => c.$$('.dc-side-list, .dc-side-section, .dc-side-empty').map((n) => n.textContent).join(' | ')

test('C9: comments.json that turns unreadable keeps the comments last read and says why, with what to do', async () => {
  const extra: { value: Record<string, unknown> | null } = { value: null }
  const c = await mountWith(extra)
  extra.value = commentsBroken
  await reload(c)
  assert.equal(banner(c), t('commentsUnreadable'))
  assert.ok(c.$$('.dc-item').length > 0, 'the comments last read are still listed, not emptied')
  assert.ok(sideText(c).includes(t('commentsUnreadable')), 'the side panel says it too')
  assert.ok(!c.root.textContent!.includes(t('noCommentsYet')), 'never "No comments yet"')
})

test('C9: a design opened with an unreadable comments.json says so instead of "No comments yet"', async () => {
  const c = await mountWith({ value: commentsBroken }, { comments: [] })
  assert.equal(banner(c), t('commentsUnreadable'))
  assert.ok(sideText(c).includes(t('commentsUnreadable')), sideText(c))
  assert.ok(!c.root.textContent!.includes(t('noCommentsYet')), sideText(c))
})

test('C9: an unreadable tweaks.json shows why in the Tweaks tab, keeps the values last read and saves nothing', async () => {
  const extra: { value: Record<string, unknown> | null } = { value: null }
  const c = await mountWith(extra, { tweakValues: { radius: 12 } })
  extra.value = { tweakValues: {}, tweaksError: 'landing/tweaks.json: Unexpected end of JSON input' }
  await reload(c)
  assert.equal(banner(c), t('tweaksUnreadable'))
  c.byName('Tweaks').click()
  await c.settle()
  assert.ok(c.root.textContent!.includes(t('tweaksUnreadable')))
  assert.equal(c.$$('.dc-tweak').length, 0, 'no controls that would show the defaults as the saved values')
  assert.equal(c.fake.called('saveTweaks').length, 0)
})

test('C9: both files unreadable: the notice names both', async () => {
  const c = await mountWith({ value: { ...commentsBroken, tweaksError: 'landing/tweaks.json: bad' } })
  assert.equal(banner(c), `${t('commentsUnreadable')} ${t('tweaksUnreadable')}`)
})

test('C9: once the file reads again the notice goes', async () => {
  const extra: { value: Record<string, unknown> | null } = { value: commentsBroken }
  const c = await mountWith(extra)
  assert.equal(banner(c), t('commentsUnreadable'))
  extra.value = null
  await reload(c)
  assert.equal(banner(c), '')
  assert.ok(!sideText(c).includes(t('commentsUnreadable')))
})
