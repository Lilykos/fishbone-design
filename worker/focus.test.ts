import { assert, test } from 'orca/testing'
import { bindFocus, clearWork, noteWork, workedOn } from './focus.ts'

const fakeStorage = () => {
  const data = new Map<string, unknown>()
  return { data, get: async (key: string) => data.get(key), set: async (key: string, value: unknown) => void data.set(key, value) }
}

test('the design last worked on is remembered, survives a restart, and a new brief forgets it', async () => {
  const storage = fakeStorage()
  bindFocus(storage as never)
  noteWork('w1', 'ember', 10)
  assert.deepEqual(await workedOn('w1'), { slug: 'ember', at: 10 })
  bindFocus(storage as never)
  assert.deepEqual(await workedOn('w1'), { slug: 'ember', at: 10 })
  clearWork('w1')
  assert.equal(await workedOn('w1'), null)
  bindFocus(storage as never)
  assert.equal(await workedOn('w1'), null)
  assert.equal(await workedOn('w2'), null)
})
