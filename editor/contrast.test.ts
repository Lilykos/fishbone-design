// The canvas's colours, in both themes (UI guide §9): the family pills, callouts, chips, menus and the Send button.
// A state's small text is its ink (the status colour mixed 50% with the foreground) on the state's tint (the colour at 14%
// over the surface it rests on) and must reach 4.5:1 on every surface it can sit on; a mark (an icon, a dot) must reach 3:1.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
/** What CSS `color-mix(in srgb, a share%, b)` paints. */
const mix = (a: string, b: string, share: number) => {
  const [one, two] = [channels(a), channels(b)]
  return `#${one.map((v, i) => Math.round(v * share + two[i]! * (1 - share)).toString(16).padStart(2, '0')).join('')}`
}

// The status colours main.ts hands the canvas (Orca has no success, warning or info colours: these are the family's).
const main = read('./main.ts')
const status = (name: string) => {
  const match = new RegExp(`${name}: (?:dark \\? "(#[0-9a-f]{6})" : )?"(#[0-9a-f]{6})"`, 'i').exec(main)
  assert.ok(match, `main.ts sets ${name} as a #rrggbb`)
  return { dark: match![1]?.toLowerCase(), light: match![2]!.toLowerCase() }
}
const info = status('statusInfo')

// Orca's palettes as the canvas sees them: the default light theme, a light one, the default dark, and a coloured theme (the owner's).
const PALETTES = {
  'Orca light': { dark: false, bg: '#ffffff', card: '#ffffff', muted: '#f5f5f5', fg: '#0a0a0a', mutedFg: '#696969', primary: '#171717', primaryFg: '#fafafa', destructive: '#e40014' },
  light: { dark: false, bg: '#ffffff', card: '#f8f8fa', muted: '#eeeef2', fg: '#18181b', mutedFg: '#6b6b74', primary: '#2563eb', primaryFg: '#ffffff', destructive: '#e5484d' },
  dark: { dark: true, bg: '#121216', card: '#1a1a20', muted: '#26262e', fg: '#ededef', mutedFg: '#a6a6b0', primary: '#7aa2ff', primaryFg: '#121216', destructive: '#e5484d' },
  'Orca dark': { dark: true, bg: '#282a36', card: '#343746', muted: '#343746', fg: '#f8f8f2', mutedFg: '#a9abc0', primary: '#bd93f9', primaryFg: '#282a36', destructive: '#e5484d' },
} as const

test('the canvas takes its status colours from the family, the same as the panel', () => {
  const tokens = read('../panel/fishbone-tokens.css')
  assert.equal(status('statusSuccess').light, /--fb-success:\s*(#[0-9a-f]{6})/i.exec(tokens)![1]!.toLowerCase())
  assert.equal(status('statusWarning').light, /--fb-warning:\s*(#[0-9a-f]{6})/i.exec(tokens)![1]!.toLowerCase())
  assert.equal(info.light, /--fb-info:\s*(#[0-9a-f]{6})/i.exec(tokens)![1]!.toLowerCase())
  assert.equal(info.dark, /html\.dark \{\s*--fb-info:\s*(#[0-9a-f]{6})/i.exec(tokens)![1]!.toLowerCase())
})

for (const [name, p] of Object.entries(PALETTES)) {
  const hues = {
    info: (p.dark ? info.dark : info.light)!,
    warning: status('statusWarning').light,
    success: status('statusSuccess').light,
    danger: p.destructive,
  }
  // Everything a pill, callout or card sits on: the page, a card, a muted well, and the header's 6% accent wash.
  const surfaces = { background: p.bg, card: p.card, muted: p.muted, wash: mix(p.primary, p.bg, 0.06) }

  test(`${name}: a state pill's ink reaches 4.5:1 on its own tint, on every surface`, () => {
    for (const [hueName, hue] of Object.entries(hues)) {
      const ink = mix(hue, p.fg, 0.5)
      for (const [surfaceName, surface] of Object.entries(surfaces)) {
        const ratio = contrast(ink, mix(hue, surface, 0.14))
        assert.ok(ratio >= 4.5, `${name}: ${hueName} ink ${ink} on its tint over ${surfaceName} is ${ratio.toFixed(2)}:1; need 4.5:1`)
      }
    }
  })

  test(`${name}: a callout keeps its text, and its fact labels and pin location (the ink) at 4.5:1`, () => {
    for (const hue of [hues.info, hues.warning, hues.danger]) {
      for (const surface of [p.bg, p.card]) {
        const tint = mix(hue, surface, 0.14)
        assert.ok(contrast(p.fg, tint) >= 4.5, `${name}: foreground on a ${hue} tint over ${surface}`)
        assert.ok(contrast(mix(hue, p.fg, 0.5), tint) >= 4.5, `${name}: the ink on a ${hue} tint over ${surface}`)
      }
    }
  })

  test(`${name}: muted text, the facts beside the pill and the menu headings reach 4.5:1`, () => {
    for (const surface of Object.values(surfaces)) assert.ok(contrast(p.mutedFg, surface) >= 4.5, `${name}: muted text on ${surface}`)
    // A menu row's hover is the foreground at 8% over the card: the row's notes turn to the foreground there, its icons stay muted (3:1).
    const hovered = mix(p.fg, p.card, 0.08)
    assert.ok(contrast(p.fg, hovered) >= 4.5, `${name}: the foreground on a hovered menu row`)
    assert.ok(contrast(p.mutedFg, hovered) >= 3, `${name}: a muted icon on a hovered menu row`)
  })

  test(`${name}: the Send button, the selected tool and the badges keep their text at 4.5:1, the Changed chip at 4.5:1`, () => {
    assert.ok(contrast(p.primaryFg, p.primary) >= 4.5, `${name}: the accent's text on the accent`)
    assert.ok(contrast(p.fg, p.bg) >= 4.5, `${name}: the Changed chip's text on the page`)
    assert.ok(contrast(mix(hues.warning, p.fg, 0.5), p.bg) >= 3, `${name}: the Changed dot on the page`)
  })

  test(`${name}: the state marks reach 3:1 on the page and on a card`, () => {
    for (const hueName of ['info', 'success', 'warning'] as const) {
      for (const surface of [p.bg, p.card]) {
        const ratio = contrast(mix(hues[hueName], p.fg, 0.5), surface)
        assert.ok(ratio >= 3, `${name}: the ${hueName} mark on ${surface} is ${ratio.toFixed(2)}:1; need 3:1`)
      }
    }
  })
}
