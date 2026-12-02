import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import en from './en.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

/** The source of every .ts file under the folders that show UI (the kind labels live in shared/), except the string table itself. */
function sourceOf(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) => {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) return sourceOf(file)
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts') || file === path.join(here, 'en.ts')) return ''
      return readFileSync(file, 'utf8')
    })
    .join('\n')
}

const source = [sourceOf(path.resolve(here, '..')), sourceOf(path.resolve(here, '../../panel')), sourceOf(path.resolve(here, '../../shared'))].join('\n')

/**
 * A key is used when its name appears as a string literal (t('key')), or it is a plural form whose
 * base name does (t(`${kind}_one`) is written as the base), or it is built from a prefix (`status_${…}`).
 */
function referenced(key: string): boolean {
  const quoted = (name: string) => source.includes(`'${name}'`) || source.includes(`"${name}"`) || source.includes(`\`${name}\``)
  if (quoted(key)) return true
  const base = key.replace(/_(one|other)$/, '')
  if (base !== key) return quoted(base)
  const prefix = key.includes('_') ? key.slice(0, key.indexOf('_')) : null
  return prefix !== null && source.includes(`${prefix}_\${`)
}

test('every string in en.ts is used by the editor, the panel or shared/', () => {
  const unused = Object.keys(en).filter((key) => !referenced(key))
  assert.deepEqual(unused, [], `unused strings: ${unused.join(', ')}`)
})
