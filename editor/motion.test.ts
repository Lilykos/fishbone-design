// F1 (UI guide §8): with reduced motion on, nothing on the canvas spins, pulses or scales, and what still fades takes 150 ms or less.
// The rules are read from the canvas stylesheet: every endless animation and every press scale must have a reduced-motion rule
// with the very same selector (so it is at least as specific) that turns it off.
import { assert, test } from 'orca/testing'
import { CANVAS_CSS } from './styles.ts'

interface Rule { selectors: string[]; body: string; reduced: boolean }

/** The style rules of the sheet, flattened, each marked with whether it sits in a reduced-motion block. */
function rules(css: string): Rule[] {
  const out: Rule[] = []
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const walk = (from: number, to: number, reduced: boolean) => {
    let at = from
    while (at < to) {
      const open = text.indexOf('{', at)
      if (open < 0 || open >= to) return
      let depth = 1
      let close = open + 1
      for (; close < to && depth; close++) depth += text[close] === '{' ? 1 : text[close] === '}' ? -1 : 0
      const head = text.slice(at, open).trim()
      if (head.startsWith('@media')) walk(open + 1, close - 1, reduced || /prefers-reduced-motion:\s*reduce/.test(head))
      else if (!head.startsWith('@keyframes')) out.push({ selectors: head.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body: text.slice(open + 1, close - 1), reduced })
      at = close
    }
  }
  walk(0, text.length, false)
  return out
}

const all = rules(CANVAS_CSS)
const reducedBodies = (selector: string) => all.filter((r) => r.reduced && r.selectors.some((s) => s === selector || s === `.dc-root ${selector}`)).map((r) => r.body)

test('F1: every endless animation on the canvas stops with reduced motion', () => {
  const endless = all.filter((r) => !r.reduced && /animation:[^;]*infinite/.test(r.body)).flatMap((r) => r.selectors)
  assert.ok(endless.includes('.dc-spin'), 'the busy spinner is among them')
  for (const selector of endless) assert.ok(reducedBodies(selector).some((body) => /animation:\s*none/.test(body)), `${selector} keeps moving with reduced motion`)
})

test('F1: pressing a canvas control scales nothing with reduced motion, the tooltip buttons\' icon and label included', () => {
  const pressed = all.filter((r) => !r.reduced && /transform:\s*scale/.test(r.body)).flatMap((r) => r.selectors).filter((s) => s.includes(':active'))
  assert.ok(pressed.some((s) => s.endsWith(' svg')), 'the icon inside a tooltip button is among them')
  for (const selector of pressed) assert.ok(reducedBodies(selector).some((body) => /transform:\s*none/.test(body)), `${selector} still scales with reduced motion`)
})

test('F1: what fades in instead with reduced motion takes 150 ms or less', () => {
  const fades = all.filter((r) => r.reduced && /animation-name:\s*dc-fade(?![\w-])/.test(r.body))
  assert.ok(fades.length > 0)
  for (const rule of fades) {
    const duration = /animation-duration:\s*(\d+)ms/.exec(rule.body)
    assert.ok(duration && Number(duration[1]) <= 150, `${rule.selectors.join(', ')} keeps its longer entrance`)
  }
})
