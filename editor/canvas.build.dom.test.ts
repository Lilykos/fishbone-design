// T12: hand an approved design or artboard to the agent to build in the project.
import { Window } from 'happy-dom'
import { assert, afterEach, test } from 'orca/testing'
import { openSendSheet } from './send-sheet.ts'
import { cancelled } from './api.ts'
import { makeComment, mountFake, type Mounted, unmount } from './test-dom.ts'

let m: Mounted | undefined
afterEach(() => {
  unmount(m)
  m = undefined
})

const click = (node: Element) => (node as HTMLElement).click()

async function mount(comments = [makeComment(1, 'pending', 'Bigger'), makeComment(2, 'sent', 'Warmer', 'pricing'), { ...makeComment(3, 'resolved', 'Typo'), resolvedAt: 50, resolution: 'Fixed the typo in the title' }]) {
  const c = (m = await mountFake(Window, { comments }))
  await c.settle(100)
  return c
}

/** Routes sends through the real send sheet, as main.ts does for a request that needs a decision. */
function withSheet(c: Mounted) {
  const sent: Array<{ text: string; kind: string }> = []
  c.fake.api.sendToAgent = async (request, onConfirm) => {
    const done = await openSendSheet({
      host: c.root,
      text: request.text,
      kind: request.kind,
      ...(request.facts ? { facts: request.facts } : {}),
      ...(request.note ? { note: request.note } : {}),
      ...(request.review ? { showRequest: true } : {}),
      ...(onConfirm ? { onConfirm } : {}),
      rows: [{ terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' }],
      preferred: null,
      onSend: async () => void sent.push({ text: request.text, kind: request.kind }),
      onLaunch: async () => {},
    })
    if (!done) throw cancelled()
  }
  return sent
}
const entry = (c: Mounted, label: string) => c.$$('.dc-popup .dc-menu-pick').find((item) => item.textContent!.trim() === label)!
const sendNow = (c: Mounted) => click(c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Send')!)

test('the design\'s More menu offers Build this design…, which opens the sheet with the exact request and the agent picker', async () => {
  const c = await mount()
  const sent = withSheet(c)
  click(c.byName('More'))
  assert.ok(c.$$('.dc-popup .dc-menu-pick').map((b) => b.textContent!.trim()).includes('Build this design…'))
  click(entry(c, 'Build this design…'))
  await c.settle(20)
  assert.equal(c.$('.dc-sheet h3')!.textContent, 'Ask the agent to build this')
  assert.deepEqual(c.$$('.dc-sheet .dc-fact').map((f) => f.textContent), ['DesignLanding page'])
  assert.match(c.$('.dc-sheet pre')!.textContent!, /^Please build the design "Landing page" in this project's code/)
  assert.ok((c.$('.dc-sheet details') as HTMLDetailsElement).open)
  assert.ok(c.$('.dc-sheet select'), 'the agent picker')
  assert.match(c.$('.dc-sheet pre')!.textContent!, /- #3 on Home: Fixed the typo in the title/)
  sendNow(c)
  await c.settle(60)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.kind, 'build')
  assert.match(c.$('.dc-toast')!.textContent!, /Asked the agent to build Landing page/)
})

test('the sheet says in one line that comments are still open, and does not stop the send', async () => {
  const c = await mount()
  const sent = withSheet(c)
  click(c.byName('More'))
  click(entry(c, 'Build this design…'))
  await c.settle(20)
  const note = c.$('.dc-sheet-note')!
  assert.equal(note.textContent, '2 comments are still open on this design.')
  assert.equal(note.getAttribute('role'), 'status')
  assert.equal((c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Send') as HTMLButtonElement).disabled, false)
  sendNow(c)
  await c.settle(60)
  assert.equal(sent.length, 1)
})

test('with no open comment the sheet has no such line, and with one it says so in the singular', async () => {
  const c = await mount([{ ...makeComment(3, 'resolved', 'Typo'), resolvedAt: 50, resolution: 'Fixed' }])
  withSheet(c)
  click(c.byName('More'))
  click(entry(c, 'Build this design…'))
  await c.settle(20)
  assert.equal(c.$('.dc-sheet-note'), null)
  click(c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Cancel')!)
  await c.settle(60)
  unmount(m)
  const one = await mount([makeComment(1, 'pending', 'Bigger')])
  withSheet(one)
  click(one.byName('More'))
  click(entry(one, 'Build this design…'))
  await one.settle(20)
  assert.equal(one.$('.dc-sheet-note')!.textContent, '1 comment is still open on this design.')
})

test('an artboard\'s menu offers Build this artboard…, and the request is for that one page', async () => {
  const c = await mount()
  const sent = withSheet(c)
  click(c.$('[data-board="pricing"] .dc-board-size')!)
  click(entry(c, 'Build this artboard…'))
  await c.settle(20)
  assert.deepEqual(c.$$('.dc-sheet .dc-fact').map((f) => f.textContent), ['DesignLanding page', 'ArtboardPricing'])
  const text = c.$('.dc-sheet pre')!.textContent!
  assert.match(text, /build the artboard "Pricing" of the design "Landing page"/)
  assert.match(text, /pricing\.html/)
  assert.ok(!text.includes('home.html'))
  sendNow(c)
  await c.settle(60)
  assert.equal(sent[0]!.kind, 'build')
})

test('a build request marks no comment sent and leaves the canvas as it was', async () => {
  const c = await mount()
  withSheet(c)
  click(c.byName('More'))
  click(entry(c, 'Build this design…'))
  await c.settle(20)
  sendNow(c)
  await c.settle(100)
  assert.equal(c.fake.called('markSent').length, 0)
  assert.deepEqual(c.fake.state.comments.map((x) => x.status), ['pending', 'sent', 'resolved'])
  assert.equal(c.$('.dc-waiting'), null, 'nothing waits for new artboards')
  assert.equal(c.$('.dc-toast-error'), null)
})

test('cancelling the build sheet sends nothing', async () => {
  const c = await mount()
  const sent = withSheet(c)
  click(c.byName('More'))
  click(entry(c, 'Build this design…'))
  await c.settle(20)
  click(c.$$('.dc-sheet button').find((b) => b.textContent!.trim() === 'Cancel')!)
  await c.settle(60)
  assert.equal(sent.length, 0)
  assert.equal(c.$('.dc-toast'), null)
})
