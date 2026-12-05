// The worker and the agents' CLI change comments.json (and design.json) under one lock file, so a comment
// the person adds and one the agent resolves at the same moment both survive (review C4).
import { assert, test } from 'orca/testing'
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import * as store from './store.ts'
import { lockTiming } from './store.ts'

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

// ---- A holder that pauses (review N3) ------------------------------------------------------------
// The holder is a real CLI process kept inside its transaction by a comments.json that is a FIFO: its
// read waits until the test writes the file's text into it.

const commentsFile = (root: string) => path.join(root, 'fishbone-design/minimal/comments.json')
const lockHolder = (root: string) => { try { return JSON.parse(readFileSync(lockFile(root), 'utf8')).pid } catch { return null } }

async function until(check: () => boolean, ms = 10_000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(20)
  }
}

/** Makes comments.json a FIFO and starts a CLI resolve that blocks reading it while it holds the lock. */
async function pausedResolve(root: string) {
  const text = readFileSync(commentsFile(root), 'utf8')
  rmSync(commentsFile(root))
  execFileSync('mkfifo', [commentsFile(root)])
  const child = spawn(process.execPath, [CLI, 'resolve', 'minimal', '1', 'Done by A'], { cwd: root, stdio: 'ignore' })
  const done = new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? -1)))
  await until(() => lockHolder(root) === child.pid)
  // Opening the FIFO for writing returns once the CLI has it open for reading.
  const writer = await open(commentsFile(root), 'w')
  return { child, done, text, writer }
}

/** Whatever happened, the CLI is gone and no read of the FIFO is left waiting, so a failure doesn't hang the run. */
async function cleanUp(root: string, a: { child: ChildProcess; writer: { close(): Promise<void> } } | null) {
  a?.child.kill('SIGCONT')
  a?.child.kill('SIGKILL')
  await a?.writer.close().catch(() => {})
  try {
    if (statSync(commentsFile(root)).isFIFO()) await (await open(commentsFile(root), constants.O_WRONLY | constants.O_NONBLOCK)).close()
  } catch { /* no reader left */ }
}

/** Rejects instead of waiting past `ms`. */
function within<T>(ms: number, promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not finish in ${ms} ms`)), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

test('a live holder that is slow inside its change keeps the lock past the lease (review N3)', async () => {
  const saved = lockTiming.leaseMs
  lockTiming.leaseMs = 3000
  const root = makeRoot(['minimal'])
  let a: Awaited<ReturnType<typeof pausedResolve>> | null = null
  try {
    await store.initCanvas(root)
    seed(root, 1)
    a = await pausedResolve(root)
    let added = false
    const adding = store.addComment(root, 'minimal', 'From B', anchor, 5).then(() => { added = true })
    await sleep(4500)
    assert.equal(lockHolder(root), a.child.pid, 'B must not take the lock from a live holder')
    assert.equal(added, false)
    await a.writer.writeFile(a.text)
    await a.writer.close()
    assert.equal(await within(10_000, a.done, 'A'), 0)
    await within(10_000, adding, 'B')
    const after = comments(root)
    assert.equal(after.find((c: any) => c.id === 'c-seed1').status, 'resolved')
    assert.ok(after.some((c: any) => c.body === 'From B'))
  } finally {
    lockTiming.leaseMs = saved
    await cleanUp(root, a)
  }
})

test('a holder paused past its lease loses the lock and does not write its old snapshot (review N3)', async () => {
  const saved = lockTiming.leaseMs
  const root = makeRoot(['minimal'])
  let a: Awaited<ReturnType<typeof pausedResolve>> | null = null
  try {
    await store.initCanvas(root)
    seed(root, 1)
    a = await pausedResolve(root)
    // A stops (as across machine sleep) with the old comments waiting in its read.
    a.child.kill('SIGSTOP')
    await a.writer.writeFile(a.text)
    await a.writer.close()
    // The file A will not see again: the same text, now a plain file.
    writeFileSync(`${commentsFile(root)}.tmp`, a.text)
    renameSync(`${commentsFile(root)}.tmp`, commentsFile(root))
    lockTiming.leaseMs = 300
    await until(() => Date.now() - statSync(lockFile(root)).mtimeMs > 400)
    await within(10_000, store.addComment(root, 'minimal', 'From B', anchor, 5), 'B')
    assert.ok(comments(root).some((c: any) => c.body === 'From B'))
    a.child.kill('SIGCONT')
    assert.equal(await within(10_000, a.done, 'A'), 0)
    const after = comments(root)
    assert.ok(after.some((c: any) => c.body === 'From B'), 'B’s comment survives A waking up')
    assert.equal(after.find((c: any) => c.id === 'c-seed1').status, 'resolved', 'A still resolves, on the current file')
  } finally {
    lockTiming.leaseMs = saved
    await cleanUp(root, a)
  }
})

test('several processes taking over one dead holder’s lock at once lose nothing (review N3)', async () => {
  const root = makeRoot(['minimal'])
  await store.initCanvas(root)
  seed(root, 6)
  const gone = spawn(process.execPath, ['-e', ''])
  await new Promise((resolve) => gone.on('exit', resolve))
  mkdirSync(path.dirname(lockFile(root)), { recursive: true })
  writeFileSync(lockFile(root), JSON.stringify({ pid: gone.pid, at: Date.now() }))
  const runs = [1, 2, 3, 4, 5, 6].map((n) => runCli(root, ['resolve', 'minimal', String(n), `Fixed ${n}`]))
  const adds = Array.from({ length: 6 }, (_, i) => store.addComment(root, 'minimal', `Added ${i}`, anchor, 10 + i))
  assert.deepEqual(await Promise.all(runs.map((run) => run.done)), [0, 0, 0, 0, 0, 0])
  await Promise.all(adds)
  const after = comments(root)
  for (let n = 1; n <= 6; n++) assert.equal(after.find((c: any) => c.id === `c-seed${n}`).status, 'resolved', `#${n}`)
  assert.equal(after.filter((c: any) => c.body.startsWith('Added ')).length, 6)
})
