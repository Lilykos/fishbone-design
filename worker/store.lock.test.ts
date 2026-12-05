// The worker and the agents' CLI change comments.json (and design.json) under one lock file, so a comment
// the person adds and one the agent resolves at the same moment both survive (review C4).
import { assert, test } from 'orca/testing'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import * as store from './store.ts'

const CLI = path.resolve('assets/dc.mjs')
const anchor = { artboardId: 'a', dcId: 'title', path: 'h1', tag: 'h1', text: 'T', html: '<h1>', rect: { x: 0, y: 0, width: 1, height: 1 } }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function seed(root: string, count: number) {
  const comments = Array.from({ length: count }, (_, i) => ({ id: `c-seed${i + 1}`, number: i + 1, body: `Seed ${i + 1}`, status: 'sent', createdAt: 1, anchor }))
  writeFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), JSON.stringify({ version: 1, nextNumber: count + 1, comments }))
}

const lockFile = (root: string) => path.join(root, 'fishbone-design/.canvas/locks/minimal__comments.json.lock')

/** Takes the comments lock as another live process would. */
function holdLock(root: string) {
  mkdirSync(path.dirname(lockFile(root)), { recursive: true })
  writeFileSync(lockFile(root), JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' })
}

function runCli(root: string, args: string[]): { done: Promise<number>; exited: () => boolean } {
  const child = spawn(process.execPath, [CLI, ...args], { cwd: root, stdio: 'ignore' })
  let finished = false
  const done = new Promise<number>((resolve) => child.on('exit', (code) => { finished = true; resolve(code ?? -1) }))
  return { done, exited: () => finished }
}

const comments = (root: string) => JSON.parse(readFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), 'utf8')).comments

test('a comment added in the canvas waits while the CLI holds the lock, and keeps the CLI’s resolution', async () => {
  const root = makeRoot(['minimal'])
  await store.initCanvas(root)
  seed(root, 1)
  holdLock(root)
  let added = false
  const adding = store.addComment(root, 'minimal', 'New one', anchor, 5).then(() => { added = true })
  await sleep(300)
  assert.equal(added, false, 'the worker must not write while the CLI holds the lock')
  // What the CLI does while it holds the lock: it resolves #1, then lets go.
  const file = path.join(root, 'fishbone-design/minimal/comments.json')
  const json = JSON.parse(readFileSync(file, 'utf8'))
  json.comments[0].status = 'resolved'
  writeFileSync(file, JSON.stringify(json))
  rmSync(lockFile(root))
  await adding
  const after = comments(root)
  assert.equal(after.find((c: any) => c.id === 'c-seed1').status, 'resolved')
  assert.ok(after.some((c: any) => c.body === 'New one'))
})

test('the CLI waits while the worker holds the lock, then resolves', async () => {
  const root = makeRoot(['minimal'])
  await store.initCanvas(root)
  seed(root, 1)
  holdLock(root)
  const before = readFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), 'utf8')
  const cli = runCli(root, ['resolve', 'minimal', '1', 'Done'])
  await sleep(600)
  assert.equal(cli.exited(), false, 'the CLI must not write while the worker holds the lock')
  assert.equal(readFileSync(path.join(root, 'fishbone-design/minimal/comments.json'), 'utf8'), before)
  rmSync(lockFile(root))
  assert.equal(await cli.done, 0)
  assert.equal(comments(root)[0].status, 'resolved')
})

test('comments added in the canvas and resolved by several CLI runs at once all survive', async () => {
  const root = makeRoot(['minimal'])
  await store.initCanvas(root)
  seed(root, 6)
  const runs = [1, 2, 3, 4, 5, 6].map((n) => runCli(root, ['resolve', 'minimal', String(n), `Fixed ${n}`]))
  const adds = Array.from({ length: 6 }, (_, i) => store.addComment(root, 'minimal', `Added ${i}`, anchor, 10 + i))
  const codes = await Promise.all(runs.map((run) => run.done))
  await Promise.all(adds)
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0])
  const after = comments(root)
  for (let n = 1; n <= 6; n++) assert.equal(after.find((c: any) => c.id === `c-seed${n}`).status, 'resolved', `#${n}`)
  assert.equal(after.filter((c: any) => c.body.startsWith('Added ')).length, 6)
  assert.ok(!existsSync(lockFile(root)), 'the lock is let go')
})

test('a lock left by a process that is gone is taken over', async () => {
  const root = makeRoot(['minimal'])
  await store.initCanvas(root)
  seed(root, 1)
  mkdirSync(path.dirname(lockFile(root)), { recursive: true })
  writeFileSync(lockFile(root), JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }))
  await store.addComment(root, 'minimal', 'After a crash', anchor, 5)
  assert.ok(comments(root).some((c: any) => c.body === 'After a crash'))
})
