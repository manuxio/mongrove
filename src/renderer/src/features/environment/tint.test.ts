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
  parseHex,
  tintStrengthsFor,
  workspaceColorVars
} from './tint'

const css = readFileSync(new URL('../../app/styles.css', import.meta.url), 'utf8')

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
    expect(tintStrengthsFor('nope', 20)).toEqual({ light: 0, dark: 0 })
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
    expect(layer.match(/var\(--tint\) var\(--tint-strength\), transparent\)/g)).toHaveLength(1)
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
        '--tint-strength-light': '0%',
        '--tint-strength-dark': '0%'
      })
    }
  })

  it('uses the requested tint strength when text stays readable', () => {
    expect(workspaceColorVars('#2e64c4', 'tint', 8)).toEqual({
      '--tint': '#2e64c4',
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
