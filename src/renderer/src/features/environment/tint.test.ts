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

  it('draws the tint as one window gradient that never exceeds the capped strength', () => {
    const tint = rule("[data-workspace-color='tint']")
    expect(tint).toMatch(/--mg-ws-shell-bg: radial-gradient\(/)
    // The gradient ends on the plain chrome.
    const gradient = /--mg-ws-shell-bg: (radial-gradient\([^;]*\));/.exec(tint)
    expect(gradient?.[1]).toMatch(/var\(--mg-panel\) \d+%\s*\)$/)
    // Every stop mixes at most --tint-strength: scale factors are below 1, and the only
    // unscaled stop is the top-left corner of the window.
    const factors = [...tint.matchAll(/var\(--tint-strength\) \* ([\d.]+)\)/g)].map((m) =>
      Number(m[1])
    )
    expect(factors.length).toBeGreaterThan(4)
    for (const factor of factors) expect(factor).toBeLessThan(1)
    // One unscaled stop per gradient (chrome and content veil), at the window's corner.
    expect(tint.match(/var\(--tint\) var\(--tint-strength\),/g)).toHaveLength(2)
    // The chrome itself stays neutral; with the tint it lets the shell gradient through.
    expect(css).toMatch(/--mg-chrome: var\(--mg-panel\);/)
    expect(css).toMatch(/background-image: var\(--mg-ws-shell-bg\)/)
  })

  it('continues the gradient over the tab content as a see-through veil', () => {
    const tint = rule("[data-workspace-color='tint']")
    const veil = /--mg-ws-content-veil: (radial-gradient\([^;]*\));/.exec(tint)?.[1] ?? ''
    // Same geometry as the chrome's gradient, mixed into transparent instead of the panel.
    const shell = /--mg-ws-shell-bg: (radial-gradient\([^;]*\));/.exec(tint)?.[1] ?? ''
    expect(veil.replace(/transparent/g, 'var(--mg-panel)')).toBe(shell)
    expect(veil).toMatch(/transparent 74%\s*\)$/)
    const after = rule("[data-workspace-color='tint'] [data-workspace-part='content']::after")
    expect(after).toMatch(/pointer-events: none/)
    expect(after).toMatch(/background-image: var\(--mg-ws-content-veil\)/)
    expect(after).toMatch(
      /background-size: var\(--mg-ws-veil-w, 100%\) var\(--mg-ws-veil-h, 100%\)/
    )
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
 * Every palette colour must allow a clearly visible tint while every chrome text keeps 4.5:1.
 * Without a tint the lowest contrast is 5.65 (light) and 6.60 (dark).
 */
describe.each(CONNECTION_COLORS)('palette colour %s', (color) => {
  const strengths = tintStrengthsFor(color, WORKSPACE_TINT_MAX)

  it('allows a clearly visible tint in both themes', () => {
    expect(strengths.light).toBeGreaterThanOrEqual(0.15)
    expect(strengths.dark).toBeGreaterThanOrEqual(0.25)
  })

  it.each(['light', 'dark'] as const)('keeps text contrast >= 4.5:1 in the %s theme', (theme) => {
    expect(minChromeContrast(color, strengths[theme], theme)).toBeGreaterThanOrEqual(MIN_CONTRAST)
  })
})
