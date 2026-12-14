/// <reference types="node" />
// Reads the real stylesheet so the test fails if the theme colours drift.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONNECTION_COLORS } from '@shared/types/connection'
import {
  CHROME_THEMES,
  MIN_CONTRAST,
  contrastRatio,
  minChromeContrast,
  mixOklab,
  parseHex,
  tintStrengthsFor
} from './tint'

describe('chrome tokens', () => {
  // The contrast check is only meaningful while CHROME_THEMES mirrors app/styles.css.
  const css = readFileSync(new URL('../../app/styles.css', import.meta.url), 'utf8')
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
    expect(tintStrengthsFor('nope')).toEqual({ light: 0, dark: 0 })
  })
})

/*
 * Measured with the palette of CONNECTION_COLORS (lowest text contrast on the tinted chrome):
 *   colour    light strength / contrast   dark strength / contrast
 *   #c0392b   16% / 4.53                  30% / 5.35
 *   #d35400   16% / 4.68                  30% / 4.99
 *   #b7950b   16% / 4.90                  29% / 4.56
 *   #1e8449   16% / 4.60                  30% / 5.16
 *   #2e64c4   16% / 4.52                  30% / 5.39
 *   #8e44ad   15% / 4.56                  30% / 5.45
 * Without a tint the lowest contrast is 5.65 (light) and 7.05 (dark).
 */
describe.each(CONNECTION_COLORS)('palette colour %s', (color) => {
  const strengths = tintStrengthsFor(color)

  it('gets a visible tint in both themes', () => {
    expect(strengths.light).toBeGreaterThanOrEqual(0.15)
    expect(strengths.dark).toBeGreaterThanOrEqual(0.25)
  })

  it.each(['light', 'dark'] as const)('keeps text contrast >= 4.5:1 in the %s theme', (theme) => {
    expect(minChromeContrast(color, strengths[theme], theme)).toBeGreaterThanOrEqual(MIN_CONTRAST)
  })
})
