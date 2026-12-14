/// <reference types="node" />
// Reads the real stylesheet so the test fails if the theme surfaces drift.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCENT_IDS } from '@shared/types/settings'
import { contrastRatio, parseHex } from '../features/environment/tint'
import { ACCENT_TOKENS, ACCENTS, accentCss } from './accents'

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')
const block = (selector: string): string =>
  new RegExp(`\\n${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
const token = (body: string, name: string): string => {
  const value = new RegExp(`--mg-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(body)?.[1]?.toLowerCase()
  if (!value) throw new Error(`--mg-${name} not found in styles.css`)
  return value
}

const THEMES = { light: block(':root'), dark: block('.dark') } as const

function contrast(a: string, b: string): number {
  const x = parseHex(a)
  const y = parseHex(b)
  if (!x || !y) throw new Error(`Invalid colour ${a} / ${b}`)
  return contrastRatio(x, y)
}

const cases = ACCENT_IDS.flatMap((id) =>
  (['light', 'dark'] as const).map((theme) => [id, theme] as const)
)

describe('accent presets', () => {
  it('cover every AccentId and every accent token', () => {
    expect(Object.keys(ACCENTS).sort()).toEqual([...ACCENT_IDS].sort())
    for (const id of ACCENT_IDS) {
      for (const theme of ['light', 'dark'] as const) {
        for (const name of ACCENT_TOKENS) expect(parseHex(ACCENTS[id][theme][name])).not.toBeNull()
      }
    }
  })

  it.each([
    ['light', ':root'],
    ['dark', '.dark']
  ] as const)('green matches the %s defaults in styles.css', (theme, selector) => {
    const body = block(selector)
    for (const name of ACCENT_TOKENS) expect(ACCENTS.green[theme][name]).toBe(token(body, name))
  })

  it.each(cases)('%s / %s meets WCAG contrast', (id, theme) => {
    const p = ACCENTS[id][theme]
    const body = THEMES[theme]
    const surfaces = ['surface', 'surface-muted', 'panel'].map((name) => token(body, name))

    // Text on accent buttons (normal text, AA).
    expect(contrast(p['accent-fg'], p.accent)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(p['accent-fg'], p['accent-hover'])).toBeGreaterThanOrEqual(4.5)
    // Accent-coloured text on the backgrounds it is used on.
    for (const bg of [...surfaces, p['accent-subtle']]) {
      expect(contrast(p['accent-text'], bg)).toBeGreaterThanOrEqual(4.5)
    }
    // Focus ring: non-text contrast against the surface (WCAG 1.4.11).
    expect(contrast(p.focus, token(body, 'surface'))).toBeGreaterThanOrEqual(3)
  })

  it('builds CSS for both themes', () => {
    const out = accentCss('blue')
    expect(out).toContain('html:root {')
    expect(out).toContain('html:root.dark {')
    expect(out).toContain(`--mg-accent: ${ACCENTS.blue.light.accent};`)
    expect(out).toContain(`--mg-focus: ${ACCENTS.blue.dark.focus};`)
  })
})
