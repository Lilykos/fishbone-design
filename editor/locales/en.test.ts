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

/** The editor's own code (not the string table, the artboard runtime or the styles), with its comments taken out. */
function codeOf(dir: string): Array<[string, string]> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): Array<[string, string]> => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'locales' ? [] : codeOf(file)
    // The artboard runtime, the styles and the icons are code of their own; the test helpers are not shipped.
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts') || /^(runtime|styles|icons|test-)/.test(entry.name)) return []
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      // A developer's error message is not shown to the person.
      .filter((line) => !line.trim().startsWith('//') && !line.includes('new Error('))
      .join('\n')
    return [[file, text]]
  })
}

/** Text a person reads in the canvas: a literal that starts with a capital and has two or more words (not a class name or a key). */
test('T26: the canvas writes no English out in code: its sentences are all in en.ts', () => {
  const sentence = /^[A-Z][^\s{}<>=;()\[\]\/\\:#.,]*(?:[ .,!?…][^\s{}<>=;()\[\]\/\\#:]+)+$/
  const found: string[] = []
  for (const [file, text] of codeOf(path.resolve(here, '..'))) {
    const literals = [...text.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)]
    for (const match of literals) {
      const value = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\$\{[^}]*\}/g, '').trim()
      if (value.split(/\s+/).length >= 2 && sentence.test(value)) found.push(`${path.relative(here, file)}: ${value}`)
    }
  }
  assert.deepEqual(found, [], 'English written out in code')
})
