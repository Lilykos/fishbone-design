// The panel's colours, in both themes (UI guide §9). A state's small text is its ink (the status colour mixed 50% with the
// foreground) on the state's tint (the colour at 14% over the surface it rests on), and it must reach 4.5:1 on every
// surface a callout, pill or row can sit on; a state's mark (a dot, a check, the spinner) must reach 3:1. The status
// colours are read from fishbone-tokens.css, the same file the panel loads, so a change there is checked here.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const tokens = read('./fishbone-tokens.css')

/** A token's #rrggbb in the light `:root` block or the `html.dark` one. */
function token(name: string, scope: ':root' | 'html.dark' = ':root'): string {
  const block = tokens.slice(tokens.indexOf(`${scope} {`))
  const body = block.slice(0, block.indexOf('}'))
  const match = new RegExp(`--fb-${name}:\\s*(?:var\\([^,]+,\\s*)?(#[0-9a-f]{6})`, 'i').exec(body)
  assert.ok(match, `--fb-${name} has a #rrggbb value in ${scope}`)
  return match![1]!.toLowerCase()
}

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

// Orca's palettes as the panel sees them: its default light and dark themes, and a coloured theme (the owner's).
const PALETTES = {
  light: { dark: false, bg: '#ffffff', card: '#f8f8fa', muted: '#eeeef2', fg: '#18181b', mutedFg: '#6b6b74', primary: '#2563eb', primaryFg: '#ffffff', destructive: '#e5484d' },
  dark: { dark: true, bg: '#121216', card: '#1a1a20', muted: '#26262e', fg: '#ededef', mutedFg: '#a6a6b0', primary: '#7aa2ff', primaryFg: '#121216', destructive: '#e5484d' },
  'Orca dark': { dark: true, bg: '#282a36', card: '#343746', muted: '#343746', fg: '#f8f8f2', mutedFg: '#a9abc0', primary: '#bd93f9', primaryFg: '#282a36', destructive: '#e5484d' },
  // Orca 1.4.287's default light theme, read from its bundled CSS: the one the family look is drawn for.
  'Orca light': { dark: false, bg: '#ffffff', card: '#ffffff', muted: '#f5f5f5', fg: '#0a0a0a', mutedFg: '#696969', primary: '#171717', primaryFg: '#fafafa', destructive: '#e40014' },
} as const

for (const [name, p] of Object.entries(PALETTES)) {
  const hues = {
    info: token('info', p.dark ? 'html.dark' : ':root'),
    warning: token('warning'),
    success: token('success'),
    danger: p.destructive,
  }
  const surfaces = { background: p.bg, card: p.card, muted: p.muted }

  test(`${name}: a state's ink reaches 4.5:1 on its own tint, on every surface`, () => {
    for (const [hueName, hue] of Object.entries(hues)) {
      const ink = mix(hue, p.fg, 0.5)
      for (const [surfaceName, surface] of Object.entries(surfaces)) {
        const ratio = contrast(ink, mix(hue, surface, 0.14))
        assert.ok(ratio >= 4.5, `${name}: ${hueName} ink ${ink} on its tint over ${surfaceName} is ${ratio.toFixed(2)}:1; need 4.5:1`)
      }
    }
  })

  test(`${name}: the banner and the stale callout keep their text at 4.5:1`, () => {
    // The banner's text is the foreground (the sentence) or muted (the line above it) on the tint over the panel background.
    for (const hue of [hues.info, hues.warning, hues.danger]) {
      const tint = mix(hue, p.bg, 0.14)
      assert.ok(contrast(p.fg, tint) >= 4.5, `${name}: foreground on a ${hue} tint`)
      assert.ok(contrast(mix(hue, p.fg, 0.5), tint) >= 4.5, `${name}: the ink on a ${hue} tint`)
    }
    // The idle banner and the footer: muted text on the panel background and on the header's accent wash.
    for (const surface of [p.bg, p.card, mix(p.primary, p.bg, 0.06)]) assert.ok(contrast(p.mutedFg, surface) >= 4.5, `${name}: muted text on ${surface}`)
  })

  test(`${name}: the marks reach 3:1 on the panel background and on a row's card`, () => {
    // Working (the spinner and the active artboard), done (the check), needs you (a row's mark) and unreadable (its mark) are drawn in the ink, never the pale fill.
    for (const hueName of ['info', 'success', 'warning', 'danger'] as const) {
      for (const surface of [p.bg, p.card]) {
        const ratio = contrast(mix(hues[hueName], p.fg, 0.5), surface)
        assert.ok(ratio >= 3, `${name}: the ${hueName} mark on ${surface} is ${ratio.toFixed(2)}:1; need 3:1`)
      }
    }
  })

  test(`${name}: the headline pill, its follow-on facts and the small labels keep 4.5:1`, () => {
    // The pill is the accent with its own foreground; the facts are muted (or warning ink when not refreshed) over the header's accent wash.
    assert.ok(contrast(p.primaryFg, p.primary) >= 4.5, `${name}: the pill's text on the accent is ${contrast(p.primaryFg, p.primary).toFixed(2)}:1`)
    const wash = mix(p.primary, p.bg, 0.06)
    assert.ok(contrast(mix(hues.warning, p.fg, 0.5), wash) >= 4.5, `${name}: warning ink on the header wash`)
    // The 9.5px fact labels (Artboards, Started, workspace names) are muted on the panel background and on a card.
    for (const surface of [p.bg, p.card]) assert.ok(contrast(p.mutedFg, surface) >= 4.5, `${name}: a fact label on ${surface}`)
    // The footer in warning ink when the designs are stale, on the panel background.
    assert.ok(contrast(mix(hues.warning, p.fg, 0.5), p.bg) >= 4.5, `${name}: the stale footer`)
  })

  test(`${name}: a Needs you row keeps its text at 4.5:1 on the tint and on the row's hover and pressed tints`, () => {
    // A row on the callout: the title in the foreground, the sentence and the age in ink. Hover lays 8% of the hue over the 14% tint, pressed 14%.
    for (const share of [0.14, 0.14 + 0.08 * 0.86, 0.14 + 0.14 * 0.86]) {
      const tint = mix(hues.warning, p.bg, share)
      assert.ok(contrast(p.fg, tint) >= 4.5, `${name}: the title on a ${share.toFixed(2)} warning tint`)
      assert.ok(contrast(mix(hues.warning, p.fg, 0.5), tint) >= 4.5, `${name}: the sentence on a ${share.toFixed(2)} warning tint`)
    }
  })
}

test('the panel draws working in info blue, needs you in warning and done in success, with no violet left', () => {
  const css = read('./home-css.ts')
  assert.match(css, /\.tone\.info \{ --t: var\(--fb-info\)/)
  assert.match(css, /\.tone\.warning, \.tone\[data-tone="warning"\] \{ --t: var\(--fb-warning\)/)
  assert.match(css, /\.tl li\.done \.mk \{ color: var\(--fb-success-ink\)/)
  assert.ok(!/#6a4fa6|#a493e0|--oc-live|--oc-needs|--oc-done/.test(css), 'the old violet and its tones are gone')
  assert.ok(!/border-inline-start/.test(css), 'no 3px inline-start strip: Needs you is a callout')
})

test('the tokens, the logo and the wordmark the panel carries are the files in branding/fishbone', () => {
  const asString = (module: string, name: string) => {
    const text = read(module)
    const open = text.indexOf(`${name} = \``) + `${name} = \``.length
    return text.slice(open, text.lastIndexOf('`;'))
  }
  assert.equal(asString('./fishbone-tokens.ts', 'tokensCss'), read('./fishbone-tokens.css'), 'fishbone-tokens.ts is fishbone-tokens.css')
  assert.equal(asString('./logo.ts', 'LOGO_SVG'), read('../branding/fishbone/logo.svg').trim(), 'logo.ts is logo.svg')
  assert.equal(asString('./wordmark.ts', 'WORDMARK_SVG'), read('../branding/fishbone/wordmark.svg').trim(), 'wordmark.ts is wordmark.svg')
  assert.match(read('../branding/fishbone/wordmark.svg'), /aria-label="fishbone Design"/, 'the wordmark reads fishbone Design')
})
