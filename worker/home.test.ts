import { assert, mockHost, mountWorker, test } from 'orca/testing'
import fs, { chmodSync, cpSync, existsSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { initCanvas } from './store.ts'
import { resetWorkspaceCache } from './workspace.ts'

async function boot(map: Record<string, string>, context: unknown = null) {
  resetWorkspaceCache()
  const host = mockHost({ results: { ...workspaces(map), 'workspace.readContext': context, 'workspace.open': { opened: true }, 'editor.open': { opened: true }, 'statusBar.update': {} } })
  return { host, worker: await mountWorker(main, { host }) }
}

test('dc.home lists designs from every workspace that uses the canvas, newest first', async () => {
  const a = makeRoot(['minimal'])
  const b = makeRoot(['sample-alternatives'])
  const plain = makeRoot([])
  await initCanvas(a)
  await initCanvas(b)
  const old = new Date('2026-01-01')
  utimesSync(path.join(a, 'fishbone-design/minimal/a.html'), old, old)
  utimesSync(path.join(a, 'fishbone-design/minimal/design.json'), old, old)
  utimesSync(path.join(a, 'fishbone-design/minimal/style.css'), old, old)
  utimesSync(path.join(a, 'fishbone-design/minimal/assets/p.png'), old, old)
  const { worker } = await boot({ wa: a, wb: b, wp: plain })
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d) => `${d.ws}/${d.slug}`), ['wb/sample-alternatives', 'wa/minimal'])
  assert.equal(home.workspaces.length, 3)
  await worker.deactivate()
})

test('dc.home says why a design cannot be read', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  writeFileSync(path.join(a, 'fishbone-design/minimal/design.json'), '{"version":')
  const { worker } = await boot({ wa: a })
  const home = await worker.request('dc.home', {})
  assert.equal(home.designs.length, 1)
  assert.match(home.designs[0].error ?? '', /minimal\/design\.json is not valid JSON/)
  await worker.deactivate()
})

test('one workspace whose folder cannot be read shows its own error, and the other workspaces still list (#88)', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const broken = makeRoot(['minimal'])
  await initCanvas(broken)
  chmodSync(path.join(broken, 'fishbone-design'), 0o000)
  try {
    const { worker } = await boot({ wa: a, wb: broken })
    const home = await worker.request('dc.home', {})
    assert.deepEqual(home.designs.map((d) => `${d.ws}/${d.slug}`), ['wa/minimal'])
    const status = home.workspaces.find((w) => w.ws === 'wb')!.status
    assert.match(status.banner.text, /can't be read/)
    assert.equal(status.counts.designs, 0)
    await worker.deactivate()
  } finally {
    chmodSync(path.join(broken, 'fishbone-design'), 0o755)
  }
})

test('dc.cover streams the first artboard in chunks', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const { worker } = await boot({ wa: a })
  const part = await worker.request('dc.cover', { ws: 'wa', slug: 'minimal', offset: 0 })
  assert.equal(part.done, true)
  assert.equal(part.width, 390)
  assert.match(part.chunk, /Tom &amp; Jerry/)
  assert.ok(typeof part.version === 'string' && part.version.length > 0)
  await worker.deactivate()
})

test('dc.open shows the workspace, then opens its canvas on that design', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const { host, worker } = await boot({ wa: a })
  await worker.request('dc.open', { ws: 'wa', slug: 'minimal' })
  const order = host.calls.map((c) => c.method).filter((m) => m === 'workspace.open' || m === 'editor.open')
  assert.deepEqual(order, ['workspace.open', 'editor.open'])
  assert.equal(host.data().storage['open:wa'], 'minimal')
  await worker.deactivate()
})

test('dc.focused answers the focused workspace by id, and null when the focus matches no workspace', async () => {
  const a = makeRoot([])
  const b = makeRoot([])
  const byId = await boot({ wa: a, wb: b }, { workspaceId: 'wb', branch: 'main', displayName: 'x', terminals: [] })
  assert.deepEqual(await byId.worker.request('dc.focused', {}), { ws: 'wb' })
  await byId.worker.deactivate()
  const unknown = await boot({ wa: a, wb: b }, { workspaceId: 'repo::/elsewhere', branch: 'main', displayName: 'nowhere', terminals: [] })
  assert.deepEqual(await unknown.worker.request('dc.focused', {}), { ws: null })
  await unknown.worker.deactivate()
})

test('#88: a burst of file changes in a watched workspace refreshes its status a few times, not once per change', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const { host, worker } = await boot({ wa: a }, null)
  await worker.request('dc.watch', { ws: 'wa' })
  // The watch arms (and looks once) a moment after it starts: let that look pass before the changes.
  await new Promise((resolve) => setTimeout(resolve, 900))
  const lists = () => host.calls.filter((c) => c.method === 'agents.list').length
  const before = lists()
  const style = path.join(a, 'fishbone-design/minimal/style.css')
  for (let i = 0; i < 8; i++) {
    writeFileSync(style, `/* ${i} */`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const refreshes = lists() - before
  assert.ok(refreshes >= 1, 'the changes refreshed the status')
  assert.ok(refreshes <= 4, `${refreshes} status refreshes for 8 changes`)
  await worker.deactivate()
})

test('#88: the last change of a burst is still looked at after the throttle wait, so the panel ends on the final state', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const { host, worker } = await boot({ wa: a }, null)
  await worker.request('dc.watch', { ws: 'wa' })
  await new Promise((resolve) => setTimeout(resolve, 900))
  const lists = () => host.calls.filter((c) => c.method === 'agents.list').length
  const before = lists()
  const style = path.join(a, 'fishbone-design/minimal/style.css')
  let lastSeenAt = 0
  let seen = before
  const poll = setInterval(() => {
    if (lists() > seen) {
      seen = lists()
      lastSeenAt = Date.now()
    }
  }, 20)
  writeFileSync(style, '/* first */')
  await new Promise((resolve) => setTimeout(resolve, 150))
  // The second change falls inside the wait that follows the first refresh: it must be held, not dropped.
  writeFileSync(style, '/* last */')
  const wroteLastAt = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 1800))
  clearInterval(poll)
  assert.ok(lastSeenAt >= wroteLastAt, 'the status was looked at again after the last change')
  await worker.deactivate()
})

test('the worker says it is ready when it starts, and names its run in dc.home and dc.ping, so an open panel can tell it restarted', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const first = await boot({ wa: a })
  const ready = first.worker.posts.find((p) => p.event === 'dc.ready')
  assert.ok(ready, 'dc.ready is posted on start')
  const run = (ready!.payload as { worker: string }).worker
  assert.equal((await first.worker.request('dc.ping', {})).worker, run)
  assert.equal((await first.worker.request('dc.home', {})).worker, run)
  await first.worker.deactivate()
})

test('a workspace whose canvas folder links out lists no designs, and the others still list theirs', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const away = makeRoot(['sample-alternatives'])
  const hostile = makeRoot([])
  rmSync(path.join(hostile, 'fishbone-design'), { recursive: true })
  symlinkSync(path.join(away, 'fishbone-design'), path.join(hostile, 'fishbone-design'))
  const { worker } = await boot({ wa: a, wh: hostile })
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs.map((d) => `${d.ws}/${d.slug}`), ['wa/minimal'])
  await assert.rejects(worker.request('dc.list', { ws: 'wh' }), (e: any) => e.code === 'invalid_params' && /links outside/.test(e.message))
  await worker.deactivate()
})

test('U1: dc.home lists every design, so an older workspace and search are not cut off by a recent busy one', async () => {
  const a = makeRoot([])
  const b = makeRoot(['minimal'])
  for (let i = 0; i < 25; i++) cpSync('tests/fixtures/minimal', path.join(a, `fishbone-design/recent-${i}`), { recursive: true })
  await initCanvas(a)
  await initCanvas(b)
  // b's one design is older than all of a's.
  const old = new Date('2026-01-01')
  for (const file of ['a.html', 'design.json', 'style.css', 'assets/p.png']) utimesSync(path.join(b, 'fishbone-design/minimal', file), old, old)
  const { worker } = await boot({ wa: a, wb: b })
  const home = await worker.request('dc.home', {})
  assert.equal(home.designs.length, 26)
  assert.deepEqual(home.designs.filter((d) => d.ws === 'wb').map((d) => d.slug), ['minimal'])
  await worker.deactivate()
})

// A workspace on another host has a path that may also be a folder on this machine: it is listed as remote, and nothing is read from or written to that path (#72).
async function bootWithRemote(local: string, remote: string) {
  resetWorkspaceCache()
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'wr', kind: 'worktree', name: 'remote', project: 'shop', projectId: 'p1', path: remote, branch: 'main', hostId: 'ssh:devbox' },
          { id: 'wl', kind: 'folder', name: 'local', project: null, projectId: null, path: local, branch: null, hostId: null },
        ],
        truncated: false,
      },
      'workspace.readContext': null,
      'workspace.open': { opened: true },
      'editor.open': { opened: true },
      'statusBar.update': {},
    },
  })
  return mountWorker(main, { host })
}

test('dc.home lists a workspace on another host as remote, with no designs read from its folder here (#72)', async () => {
  const a = makeRoot(['minimal'])
  await initCanvas(a)
  const worker = await bootWithRemote(makeRoot([]), a)
  const home = await worker.request('dc.home', {})
  assert.deepEqual(home.designs, [], 'the design in the folder on this machine is not listed')
  assert.equal(home.workspaces.find((w: any) => w.ws === 'wr')!.remote, true)
  assert.notEqual(home.workspaces.find((w: any) => w.ws === 'wl')!.remote, true)
  await worker.deactivate()
})

test('dc.list and dc.init on a workspace on another host are refused, and nothing is created in its folder (#72)', async () => {
  const a = makeRoot([])
  const worker = await bootWithRemote(makeRoot([]), a)
  await assert.rejects(worker.request('dc.list', { ws: 'wr' }), (e: any) => e.code === 'unsupported' && /remote workspaces aren't supported yet/.test(e.message))
  await assert.rejects(worker.request('dc.init', { ws: 'wr' }), (e: any) => e.code === 'unsupported')
  assert.equal(existsSync(path.join(a, 'fishbone-design')), true)
  assert.equal(existsSync(path.join(a, 'fishbone-design', 'canvas.json')), false, 'no canvas entry was written')
  await worker.deactivate()
})

/**
 * Counts the synchronous file-system calls a request makes (lstat, stat, readdir). The worker imports them by name, so the
 * module's exports are re-synced after each is replaced. Work is counted, not timed, so the test does not depend on the machine.
 */
async function countSyncCalls<T>(run: () => Promise<T>): Promise<{ result: T; calls: number }> {
  const names = ['lstatSync', 'statSync', 'readdirSync'] as const
  const originals = Object.fromEntries(names.map((name) => [name, fs[name]]))
  let calls = 0
  for (const name of names) {
    const original = originals[name] as (...args: unknown[]) => unknown
    ;(fs as Record<string, unknown>)[name] = (...args: unknown[]) => {
      calls++
      return original(...args)
    }
  }
  syncBuiltinESMExports()
  try {
    return { result: await run(), calls }
  } finally {
    for (const name of names) (fs as Record<string, unknown>)[name] = originals[name]
    syncBuiltinESMExports()
  }
}

test('#88: listing designs makes file-system calls in proportion to the designs, not to their square', async () => {
  const callsFor = async (count: number) => {
    const a = makeRoot([])
    for (let i = 0; i < count; i++) cpSync('tests/fixtures/minimal', path.join(a, `fishbone-design/d-${i}`), { recursive: true })
    await initCanvas(a)
    const { worker } = await boot({ wa: a })
    const { result, calls } = await countSyncCalls(() => worker.request('dc.home', {}))
    assert.equal(result.designs.length, count)
    await worker.deactivate()
    return calls
  }
  const small = await callsFor(40)
  const large = await callsFor(120)
  // Linear work triples from 40 designs to 120; the old per-design lookup of the whole canvas folder grew nine-fold.
  assert.ok(large < 5 * small, `${large} calls for 120 designs against ${small} for 40`)
})
