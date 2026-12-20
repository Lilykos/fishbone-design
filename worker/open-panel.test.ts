import { assert, test } from 'orca/testing'
import { needsShell, openPanel, pluginKey, unsafeInShell } from './open-panel.ts'

test("the plugin key comes from Orca's install folder, else it's a development folder", () => {
  assert.equal(pluginKey(`/Users/j/Library/Application Support/orca/plugins/lilykos.fishbone-design/${'a'.repeat(64)}`), 'lilykos.fishbone-design')
  assert.equal(pluginKey('/Users/j/Library/Application Support/orca/plugins/lilykos.fishbone-design/current/'), 'lilykos.fishbone-design')
  assert.equal(pluginKey('/Users/j/code/fishbone-design/'), 'local.fishbone-design')
})

test("Design: Open panel asks Orca's CLI to show the home panel, trying PATH and then the app's own copy", async () => {
  const runs: [string, string[]][] = []
  const result = await openPanel('/x/fishbone-design', async (command, args) => {
    runs.push([command, args])
    if (command === 'orca') throw new Error('ENOENT')
    return '{"ok":true}'
  }, 'darwin', {})
  assert.equal(result, 'Opened fishbone Design.')
  assert.deepEqual(runs, [
    ['orca', ['plugin', 'open', 'local.fishbone-design', '--panel', 'home', '--json']],
    ['/Applications/Orca.app/Contents/Resources/bin/orca', ['plugin', 'open', 'local.fishbone-design', '--panel', 'home', '--json']],
  ])
  assert.match(await openPanel('/x', async () => Promise.reject(new Error('no')), 'darwin', {}), /Open fishbone Design from the sidebar/)
})

test("Orca's CLI is looked for on macOS and Windows, and Orca's own pointer goes first", async () => {
  const tried = async (platform: NodeJS.Platform, env: Record<string, string | undefined> = {}) => {
    const commands: string[] = []
    await openPanel('/x', async (command) => (commands.push(command), Promise.reject(new Error('no'))), platform, env)
    return commands
  }
  assert.deepEqual(await tried('darwin'), ['orca', '/Applications/Orca.app/Contents/Resources/bin/orca'])
  assert.deepEqual(await tried('win32', { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }), ['orca', 'C:/Users/me/AppData/Local/Programs/Orca/resources/bin/orca.cmd'])
  assert.deepEqual(await tried('darwin', { ORCA_CLI_COMMAND: '/usr/bin/orca-ide' }), ['/usr/bin/orca-ide', 'orca', '/Applications/Orca.app/Contents/Resources/bin/orca'])
})

test("Orca's Windows command is a .cmd file, so it alone is started through a shell", () => {
  assert.equal(needsShell('C:/Users/me/AppData/Local/Programs/Orca/resources/bin/orca.cmd'), true)
  assert.equal(needsShell('C:\\tools\\orca.BAT'), true)
  assert.equal(needsShell('orca'), false)
  assert.equal(needsShell('/Applications/Orca.app/Contents/Resources/bin/orca'), false)
})

test("a word cmd.exe would act on is never put on a shell line", () => {
  for (const word of ['a"b', '%PATH%', 'a&calc', 'a^b', 'a|b', 'a>b', 'a\nb', 'a!b']) assert.equal(unsafeInShell(word), true, word)
  for (const word of ['local.fishbone-design', 'C:/Users/me/App Data/Local/Programs/Orca/resources/bin/orca.cmd', '--json']) assert.equal(unsafeInShell(word), false, word)
})
