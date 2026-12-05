import { assert, test } from 'orca/testing'
import { applyTweaksPrompt, commentsPrompt, newDesignPrompt, sentComments, tweaksPrompt } from './prompts.ts'

const manifest = { version: 1 as const, title: 'Demo', kind: 'other' as const, artboards: [{ id: 'a', title: 'A', file: 'a.html', width: 390 }],
  tweaks: [{ id: 'accent', label: 'Accent', type: 'color' as const, var: '--accent', default: '#000000' }] }
const comment = (n: number) => ({ id: `c-000${n}`, number: n, body: 'Bigger', status: 'pending' as const, createdAt: 1,
  anchor: { artboardId: 'a', dcId: 'title', path: 'h1', tag: 'h1', text: 'T', html: '<h1>', rect: { x: 0, y: 0, width: 1, height: 1 } } })

const all = () => [
  commentsPrompt('demo', manifest, [comment(1)]),
  commentsPrompt('demo', manifest, [comment(1), comment(2)]),
  newDesignPrompt('A pricing page', 'wireframe'),
  tweaksPrompt('demo', manifest),
  applyTweaksPrompt('demo', manifest, { accent: '#ff0000' })
]

test('prompts point agents at the CLI, never at Paseo tools', () => {
  for (const p of all()) {
    assert.ok(!/design_(create|list|read|resolve_comments|set_tweaks)/.test(p), p)
    assert.match(p, /node fishbone-design\/\.canvas\/dc\.mjs/)
  }
})

test('prompts send agents to the Orca guide', () => {
  assert.match(newDesignPrompt('x'), /fishbone-design\/\.canvas\/GUIDE\.md/)
})

test('one comment reads "this comment"', () => {
  assert.match(commentsPrompt('demo', manifest, [comment(1)]), /for this comment from/)
  assert.match(commentsPrompt('demo', manifest, [comment(1), comment(2)]), /for these 2 comments from/)
})

test('the comments prompt’s resolve command names each comment by its id, with its pin number in the note (review N4)', () => {
  const text = commentsPrompt('demo', manifest, [comment(1), comment(2)])
  assert.ok(text.includes('node fishbone-design/.canvas/dc.mjs resolve demo c-0001 "<what you changed for #1>" c-0002 "<what you changed for #2>"'), text)
})

test('the comments a prompt carries are read back from it, pin number to id', () => {
  assert.deepEqual(sentComments(commentsPrompt('demo', manifest, [comment(1), comment(2)])), { 1: 'c-0001', 2: 'c-0002' })
  assert.deepEqual(sentComments('Please revise. resolve demo 1 "<what you changed>"'), {})
})
