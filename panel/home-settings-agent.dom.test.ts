import { Window } from 'happy-dom'
import { assert, test } from 'orca/testing'
import { design, loadHome } from './test-home.ts'

test('a default agent other than Claude comes first among the new agents', async () => {
  const home = await loadHome(Window, { designs: [design('landing', 'Landing page')], focused: 'w1', settings: { defaultAgent: 'codex' } })
  const agent = home.$('#f-agent') as HTMLSelectElement
  assert.deepEqual([...agent.options].map((o) => o.value), ['codex', 'claude', 'gemini', 'opencode'])
  assert.equal(agent.value, 'codex')
})
