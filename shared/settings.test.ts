import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { DEFAULT_SETTINGS, normalizeSettings, PIN_CHOICES, readSettings, SETTING_KEYS, writeSetting } from './settings.ts'

interface Declared {
  key: string
  type: string
  default: unknown
  enum?: string[]
  enumLabels?: string[]
}
const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
const declared: Declared[] = manifest.contributes.settings

test('the manifest declares exactly the settings the module knows, with the same defaults', () => {
  assert.deepEqual(declared.map((s) => s.key), [...SETTING_KEYS])
  for (const setting of declared) assert.equal(setting.default, DEFAULT_SETTINGS[setting.key as keyof typeof DEFAULT_SETTINGS], setting.key)
  assert.ok(manifest.capabilities.some((c: { kind: string }) => c.kind === 'settings:own'))
})

test('every enum in the manifest has a label each and only values the module accepts', () => {
  for (const setting of declared.filter((s) => s.enum)) {
    assert.equal(setting.enumLabels!.length, setting.enum!.length, setting.key)
    for (const value of setting.enum!) {
      const read = normalizeSettings({ [setting.key]: value })
      assert.equal(read[setting.key as keyof typeof read], value, `${setting.key}=${value}`)
    }
  }
})

function luminance(hex: string): number {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

test('every pin colour keeps white text at 4.5:1', () => {
  assert.equal(Object.keys(PIN_CHOICES).length, 4)
  for (const [name, hex] of Object.entries(PIN_CHOICES)) assert.ok(1.05 / (luminance(hex) + 0.05) >= 4.5, name)
})

test('the pin colours are the four swatches of the mockup, in its order: orange, pink, purple, teal', () => {
  assert.deepEqual(Object.entries(PIN_CHOICES), [
    ['terracotta', '#c2512f'],
    ['magenta', '#b8327a'],
    ['violet', '#7c4dd6'],
    ['teal', '#0e7c86'],
  ])
  // A pin colour saved under the retired name reads as the default.
  assert.equal(normalizeSettings({ pinColor: 'graphite' }).pinColor, 'terracotta')
})

test('missing or invalid values read as their defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(normalizeSettings({ designsList: 'tiles', pinColor: 'red', showOtherWorkspaces: 'yes', startKind: 'sketch' }), DEFAULT_SETTINGS)
  const changed = normalizeSettings({ designsList: 'list', defaultAgent: 'ask', openCanvasOnCreate: false, notifyWhenFinished: false })
  assert.equal(changed.designsList, 'list')
  assert.equal(changed.defaultAgent, 'ask')
  assert.equal(changed.openCanvasOnCreate, false)
  assert.equal(changed.notifyWhenFinished, false)
  assert.equal(changed.notifyWhenNeedsAnswer, true)
})

test('readSettings and writeSetting work from any frame and never throw', async () => {
  const stored: Record<string, unknown> = { designsList: 'list' }
  const source = { settings: { get: async () => stored, set: async (key: string, value: unknown) => void (stored[key] = value) } }
  assert.equal((await readSettings(source)).designsList, 'list')
  await writeSetting(source, 'designsList', 'grid')
  assert.equal(stored.designsList, 'grid')
  const broken = { settings: { get: async () => Promise.reject(new Error('no settings')), set: async () => Promise.reject(new Error('no')) } }
  assert.deepEqual(await readSettings(broken), DEFAULT_SETTINGS)
  await writeSetting(broken, 'pinColor', 'violet')
  assert.deepEqual(await readSettings(null), DEFAULT_SETTINGS)
})
