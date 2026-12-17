/// <reference types="node" />
// Reads the real stylesheet so the test fails if the theme colours drift.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONNECTION_COLORS, WORKSPACE_TINT_MAX } from '@shared/types/connection'
import {
  CHROME_THEMES,
  MIN_CONTRAST,
  contrastRatio,
  maxSafeStrength,
  minChromeContrast,
  mixOklab,
  multiplyOverlay,
  overlay,
  parseHex,
  tintStrengthsFor,
  vividTint,
  workspaceColorVars
} from './tint'

const css = readFileSync(new URL('../../app/styles.css', import.meta.url), 'utf8')

/** OKLab of an sRGB colour (0..1 channels). */
function lab(rgb: [number, number, number]): number[] {
  const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = rgb.map(toLinear) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

describe('chrome tokens', () => {
  // The contrast check is only meaningful while CHROME_THEMES mirrors app/styles.css.
  const block = (selector: string): string =>
    new RegExp(`\\n${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  const token = (body: string, name: string): string | undefined =>
    new RegExp(`--mg-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(body)?.[1]?.toLowerCase()

  it.each([
    ['light', ':root'],
    ['dark', '.dark']
  ] as const)('match the %s theme in styles.css', (theme, selector) => {
    const body = block(selector)
    const names = ['fg', 'fg-muted', 'danger', 'warning', 'success']
    expect(token(body, 'panel')).toBe(CHROME_THEMES[theme].panel)
    expect(token(body, 'surface')).toBe(CHROME_THEMES[theme].surface)
    expect(names.map((n) => token(body, n))).toEqual([...CHROME_THEMES[theme].texts])
  })
})

describe('tint maths', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio([0, 0, 0], [1, 1, 1])).toBeCloseTo(21, 5)
    expect(contrastRatio([1, 1, 1], [1, 1, 1])).toBeCloseTo(1, 5)
  })

  it('mixes in oklab like CSS color-mix at the extremes', () => {
    const red = parseHex('#c0392b')!
    const white = parseHex('#ffffff')!
    mixOklab(red, 0, white).forEach((v, i) => expect(v).toBeCloseTo(white[i]!, 3))
    mixOklab(red, 1, white).forEach((v, i) => expect(v).toBeCloseTo(red[i]!, 3))
  })

  it('rejects invalid colours', () => {
    expect(parseHex('red')).toBeNull()
    expect(vividTint('nope')).toBeNull()
    expect(tintStrengthsFor('nope', 20)).toEqual({ light: 0, dark: 0 })
  })

  it('multiplies like mix-blend-mode: multiply', () => {
    const red = parseHex('#c0392b')!
    const white = parseHex('#ffffff')!
    // Over white, multiply is the same as a normal overlay; over black it stays black.
    multiplyOverlay(red, 0.3, white).forEach((v, i) => {
      expect(v).toBeCloseTo(overlay(red, 0.3, white)[i]!, 6)
    })
    expect(multiplyOverlay(red, 0.3, [0, 0, 0])).toEqual([0, 0, 0])
    expect(multiplyOverlay(red, 0, red)).toEqual(red)
  })

  it('makes a colour vivid without changing its hue or lightness', () => {
    const oklab = (hex: string): number[] => lab(parseHex(hex)!)
    for (const color of CONNECTION_COLORS) {
      const vivid = vividTint(color)!
      const [l0, a0, b0] = oklab(color) as [number, number, number]
      const [l1, a1, b1] = oklab(vivid) as [number, number, number]
      expect(Math.abs(l1 - l0)).toBeLessThan(0.01)
      expect(Math.hypot(a1, b1)).toBeGreaterThanOrEqual(Math.hypot(a0, b0) - 0.005)
      const hue = (a: number, b: number): number => Math.atan2(b, a)
      expect(Math.abs(hue(a1, b1) - hue(a0, b0))).toBeLessThan(0.03)
    }
    // Already at the edge of sRGB: unchanged. Greys stay grey.
    expect(vividTint('#d35400')).toBe('#d35400')
    expect(vividTint('#808080')).toBe('#808080')
  })
})

describe('workspace colour styles', () => {
  const rule = (selector: string): string =>
    new RegExp(`\n${selector.replace(/[[\].]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''

  it('are defined in styles.css: 3 px line, 2 px frame, tint per theme', () => {
    expect(rule("[data-workspace-color='line']")).toMatch(/--mg-ws-line:\s*3px/)
    expect(rule("[data-workspace-color='border']")).toMatch(/--mg-ws-frame:\s*2px/)
    expect(rule("[data-workspace-color='tint']")).toMatch(
      /--tint-strength: var\(--tint-strength-light/
    )
    expect(css).toMatch(
      /\.dark \[data-workspace-color='tint'\] \{\s*--tint-strength: var\(--tint-strength-dark/
    )
  })

  it('draws the tint as one see-through layer over the whole window', () => {
    const tint = rule("[data-workspace-color='tint']")
    const layer = /--mg-ws-tint-layer: (radial-gradient\([^;]*\));/.exec(tint)?.[1] ?? ''
    // From the window's top-left corner, fading out to nothing.
    expect(layer).toMatch(/^radial-gradient\(\s*ellipse [^,]* at 0% 0%,/)
    expect(layer).toMatch(/transparent 74%\s*\)$/)
    // Every stop is at most --tint-strength opaque: scale factors are below 1, and the only
    // unscaled stop is the top-left corner.
    const factors = [...layer.matchAll(/var\(--tint-strength\) \* ([\d.]+)\)/g)].map((m) =>
      Number(m[1])
    )
    expect(factors.length).toBeGreaterThan(4)
    for (const factor of factors) expect(factor).toBeLessThan(1)
    expect(layer.match(/var\(--mg-ws-tint\) var\(--tint-strength\), transparent\)/g)).toHaveLength(
      1
    )
    // The layer colour is the vivid colour, multiplied in the light theme only.
    expect(tint).toMatch(/--mg-ws-tint: var\(--tint-layer, var\(--tint\)\);/)
    expect(tint).toMatch(/--mg-ws-tint-blend: multiply;/)
    expect(css).toMatch(/\.dark \[data-workspace-color='tint'\] \{[^}]*--mg-ws-tint-blend: normal;/)
    expect(css).toMatch(/mix-blend-mode: var\(--mg-ws-tint-blend, normal\);/)
    expect(CHROME_THEMES.light.blend).toBe('multiply')
    expect(CHROME_THEMES.dark.blend).toBe('normal')
    // Drawn once, above the shell's parts, letting clicks through.
    const after = rule("[data-workspace-color='tint'][data-workspace-part='shell']::after,")
    expect(after).toBe('')
    expect(css).toMatch(
      /\[data-workspace-part='shell'\]::after \{[^}]*pointer-events: none;[^}]*background-image: var\(--mg-ws-tint-layer\);/
    )
    // The chrome itself stays neutral: no part draws a gradient of its own.
    expect(css).toMatch(/--mg-chrome: var\(--mg-panel\);/)
    expect(css.match(/var\(--mg-ws-tint-layer\)/g)).toHaveLength(1)
  })

  it('sets no tint strength for the line and border styles', () => {
    for (const style of ['line', 'border'] as const) {
      expect(workspaceColorVars('#c0392b', style, 30)).toEqual({
        '--tint': '#c0392b',
        '--tint-layer': vividTint('#c0392b'),
        '--tint-strength-light': '0%',
        '--tint-strength-dark': '0%'
      })
    }
  })

  it('uses the requested tint strength when text stays readable', () => {
    expect(workspaceColorVars('#2e64c4', 'tint', 8)).toEqual({
      '--tint': '#2e64c4',
      '--tint-layer': vividTint('#2e64c4'),
      '--tint-strength-light': '8%',
      '--tint-strength-dark': '8%'
    })
    expect(tintStrengthsFor('#2e64c4', 0)).toEqual({ light: 0, dark: 0 })
  })

  it('caps a strong tint per theme', () => {
    const strengths = tintStrengthsFor('#c0392b', WORKSPACE_TINT_MAX)
    expect(strengths.light).toBeLessThan(WORKSPACE_TINT_MAX / 100)
    expect(strengths.light).toBe(maxSafeStrength('#c0392b', 'light'))
    expect(strengths.dark).toBeLessThanOrEqual(WORKSPACE_TINT_MAX / 100)
  })
})

/*
 * Every palette colour must allow a clearly visible tint while every text (chrome and tab
 * content, tinted by the layer too) keeps 4.5:1. Without a tint the lowest contrast is
 * 5.65 (light) and 6.60 (dark).
 */
describe.each(CONNECTION_COLORS)('palette colour %s', (color) => {
  const strengths = tintStrengthsFor(color, WORKSPACE_TINT_MAX)

  it('allows a clearly visible tint in both themes', () => {
    expect(strengths.light).toBeGreaterThanOrEqual(0.15)
    expect(strengths.dark).toBeGreaterThanOrEqual(0.18)
  })

  it.each(['light', 'dark'] as const)('keeps text contrast >= 4.5:1 in the %s theme', (theme) => {
    expect(minChromeContrast(color, strengths[theme], theme)).toBeGreaterThanOrEqual(MIN_CONTRAST)
  })
})

/*
 * Red and orange (and every other pair of palette colours) must be told apart in the
 * workspace, not only on the tab's top border. Measured as the OKLab distance between the
 * tinted chrome panels at the default (12 %) and the highest strength. Before the vivid,
 * multiplied layer, red and orange were 0.013 apart at 12 % and 0.024 at 40 % in the light
 * theme (0.018 and 0.032 in the dark theme).
 */
describe('palette colours stay apart', () => {
  const panelUnder = (color: string, percent: number, theme: 'light' | 'dark'): number[] => {
    const strength = tintStrengthsFor(color, percent)[theme]
    const layer = parseHex(vividTint(color)!)!
    const panel = parseHex(CHROME_THEMES[theme].panel)!
    const blend = CHROME_THEMES[theme].blend === 'multiply' ? multiplyOverlay : overlay
    return lab(blend(layer, strength, panel))
  }
  const distance = (x: number[], y: number[]): number =>
    Math.hypot(x[0]! - y[0]!, x[1]! - y[1]!, x[2]! - y[2]!)

  it.each([
    ['light', 12, 0.018],
    ['light', WORKSPACE_TINT_MAX, 0.03],
    ['dark', 12, 0.025],
    ['dark', WORKSPACE_TINT_MAX, 0.04]
  ] as const)('%s theme at %i %%', (theme, percent, minimum) => {
    for (const [i, a] of CONNECTION_COLORS.entries()) {
      for (const b of CONNECTION_COLORS.slice(i + 1)) {
        expect(
          distance(panelUnder(a, percent, theme), panelUnder(b, percent, theme))
        ).toBeGreaterThan(minimum)
      }
    }
  })
})
