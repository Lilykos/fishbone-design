// Create with a screenshot while an agent is already running: the panel stores the image, then sends the request that names it
// to that agent, and the worker keeps or removes the image by what happens to the request.
import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

const agentRow = { terminalId: 'term-1', title: 'x', agent: 'claude', state: 'waiting', sessionId: 's1' }

test('a screenshot goes to the running agent: stored first, named in the request text, and the send names it so the worker keeps it', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1', agents: [agentRow] })
  home.$('.new')!.click()
  await home.dom.settle(20)
  assert.equal((home.$('#f-agent') as HTMLSelectElement).value, 'running')
  const picker = home.$('.composer .sx input[type="file"]') as HTMLInputElement
  ;(picker as unknown as { files: unknown[] }).files = [new home.dom.win.File([new Uint8Array(20)], 'now.png', { type: 'image/png' })]
  picker.dispatchEvent(new home.dom.win.Event('change', { bubbles: true }) as unknown as Event)
  await home.dom.settle(30)
  ;(home.$('.cta .btn.pri') as HTMLButtonElement).click()
  await home.dom.settle(60)
  const names = home.requests.map((r) => r.name)
  assert.ok(names.indexOf('dc.init') < names.indexOf('dc.image.commit'))
  assert.ok(names.indexOf('dc.image.commit') < names.indexOf('dc.send'))
  const send = home.requests.find((r) => r.name === 'dc.send')!.input
  assert.equal(send.kind, 'new')
  assert.equal(send.terminalId, 'term-1')
  assert.equal(send.image, '1766484000000-0123456789ab.png')
  assert.match(send.text, /fishbone-design\/\.briefs\/1766484000000-0123456789ab\.png/)
  assert.match(send.text, /Look at the image first/)
})
