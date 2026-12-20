import { assert, test } from 'orca/testing'
import { resetWorkspaceCache, resolveRoot, workspaceDisplayName, type HostCaller } from './workspace.ts'
import { workspaces } from '../tests/helpers.ts'

const fake = (results: Record<string, unknown>): HostCaller => ({ call: async (m: string) => results[m] as never })

test('resolveRoot maps a workspace id to its path', async () => {
  assert.equal(await resolveRoot(fake(workspaces({ w1: '/tmp/ws1' })), 'w1'), '/tmp/ws1')
})

resetWorkspaceCache()
test('resolveRoot rejects an unknown id with invalid_params', async () => {
  await assert.rejects(resolveRoot(fake(workspaces({ w1: '/tmp/ws1' })), 'nope'), (e: any) => e.code === 'invalid_params')
})

test('the workspace display name matches the panel: project · name, or the name alone', () => {
  assert.equal(workspaceDisplayName({ name: 'Design Playground', project: 'orca' }), 'orca · Design Playground')
  assert.equal(workspaceDisplayName({ name: 'orca', project: 'orca' }), 'orca')
  assert.equal(workspaceDisplayName({ name: 'design', project: null }), 'design')
  assert.equal(workspaceDisplayName(undefined), null)
})

test('a workspace on another host is refused, never read as a folder on this machine (#72)', async () => {
  resetWorkspaceCache()
  const remote = { workspaces: [{ id: 'r1', kind: 'worktree', name: 'remote', project: 'p', projectId: 'p1', path: '/tmp/ws1', branch: 'main', hostId: 'ssh:devbox' }], truncated: false }
  await assert.rejects(resolveRoot(fake({ 'workspace.list': remote }), 'r1'), (e: any) => e.code === 'unsupported' && /Designs on remote workspaces aren't supported yet/.test(e.message))
})
