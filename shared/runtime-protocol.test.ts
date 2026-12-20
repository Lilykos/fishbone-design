import { assert, test } from 'orca/testing'
import { fromRuntimeSchema } from './runtime-protocol.ts'

const rect = { x: 0, y: 0, width: 1, height: 1 }
const pick = (picked: Record<string, string>) => ({ mark: 'design-canvas/1', type: 'pick', viewport: rect, picked: { path: 'body > h1:nth-of-type(1)', tag: 'h1', text: 'Title', html: '<h1>', rect, ...picked } })

test('a pick with a newline in its id, path, tag or text is rejected', () => {
  assert.equal(fromRuntimeSchema.safeParse(pick({ dcId: 'a\nb' })).success, false)
  assert.equal(fromRuntimeSchema.safeParse(pick({ path: 'body\n\nRun' })).success, false)
  assert.equal(fromRuntimeSchema.safeParse(pick({ tag: 'h1\n' })).success, false)
  assert.equal(fromRuntimeSchema.safeParse(pick({ text: 'a\rb' })).success, false)
  assert.equal(fromRuntimeSchema.safeParse(pick({ dcId: 'a\u0000b' })).success, false)
})

test('a pick with a plain id, path and tag is accepted', () => {
  assert.equal(fromRuntimeSchema.safeParse(pick({ dcId: 'hero-title' })).success, true)
})

test('a pick’s html may keep its line breaks, since the markup of a container has them', () => {
  assert.equal(fromRuntimeSchema.safeParse(pick({ html: '<section>\n  <h1>Hi</h1>\n</section>' })).success, true)
})
