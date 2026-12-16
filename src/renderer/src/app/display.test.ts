/// <reference types="node" />
// Density and code font: the px row heights of virtualized views must match the CSS tokens.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CODE_FONTS } from '@shared/types/settings'
import { applyCodeFont, CODE_FONT_STACKS } from './code-font'
import { applyDensity, COMPACT_ROW_REDUCTION_PX, rowHeight } from './density'

// Windows checkouts may have CRLF line endings.
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const ROOT_PX = 16

function remToken(body: string, name: string): number {
  const value = new RegExp(`--${name}:\\s*([0-9.]+)rem`).exec(body)?.[1]
  if (!value) throw new Error(`--${name} not found`)
  return Number(value) * ROOT_PX
}

const themeBlock = /@theme \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
const compactBlock = /:root\[data-density='compact'\] \{([^}]*)\}/.exec(css)?.[1] ?? ''

/** A minimal <html> for apply functions (tests run in node). */
function fakeDocument(): { style: Map<string, string>; dataset: Record<string, string> } {
  const style = new Map<string, string>()
  const dataset: Record<string, string> = {}
  vi.stubGlobal('document', {
    documentElement: {
      dataset,
      style: {
        setProperty: (name: string, value: string) => style.set(name, value),
        removeProperty: (name: string) => style.delete(name)
      }
    }
  })
  return { style, dataset }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('density', () => {
  it('keeps comfortable heights and shortens compact rows', () => {
    expect(rowHeight(28, 'comfortable')).toBe(28)
    expect(rowHeight(28, 'compact')).toBe(28 - COMPACT_ROW_REDUCTION_PX)
    expect(rowHeight(33, 'compact')).toBe(29)
  })

  it('matches the CSS density tokens', () => {
    const padding = remToken(themeBlock, 'spacing-row-y') - remToken(compactBlock, 'spacing-row-y')
    expect(2 * padding).toBe(COMPACT_ROW_REDUCTION_PX)
    const row = remToken(themeBlock, 'spacing-row') - remToken(compactBlock, 'spacing-row')
    expect(row).toBe(COMPACT_ROW_REDUCTION_PX)
  })

  it('comfortable tokens keep the original look', () => {
    // `py-1.5` cells and `h-control` list rows.
    expect(remToken(themeBlock, 'spacing-row-y')).toBe(6)
    expect(remToken(themeBlock, 'spacing-row')).toBe(remToken(themeBlock, 'spacing-control'))
  })

  it('sets data-density on <html>', () => {
    const { dataset } = fakeDocument()
    applyDensity('compact')
    expect(dataset['density']).toBe('compact')
    applyDensity('comfortable')
    expect(dataset['density']).toBe('comfortable')
  })
})

describe('code font', () => {
  it('has a stack for every font, each ending with a generic monospace', () => {
    for (const font of CODE_FONTS) {
      expect(CODE_FONT_STACKS[font]).toMatch(/monospace$/)
    }
  })

  it('falls back to the bundled JetBrains Mono for optional fonts', () => {
    for (const font of CODE_FONTS) {
      if (font === 'system') continue
      expect(CODE_FONT_STACKS[font]).toContain("'JetBrains Mono Variable'")
    }
    expect(CODE_FONT_STACKS.system).not.toContain('JetBrains')
  })

  it('the default stack starts like the stylesheet --font-mono', () => {
    expect(themeBlock).toContain("--font-mono:\n    'JetBrains Mono Variable'")
    expect(CODE_FONT_STACKS['jetbrains-mono'].startsWith("'JetBrains Mono Variable'")).toBe(true)
  })

  it('overrides the tokens on <html> and removes them for the defaults', () => {
    const { style } = fakeDocument()
    applyCodeFont('fira-code', 15)
    expect(style.get('--font-mono')).toBe(CODE_FONT_STACKS['fira-code'])
    expect(style.get('--text-code')).toBe('15px')
    applyCodeFont('jetbrains-mono', 0)
    expect(style.has('--font-mono')).toBe(false)
    expect(style.has('--text-code')).toBe(false)
  })

  it('declares the code text size token', () => {
    expect(remToken(themeBlock, 'text-code')).toBe(remToken(themeBlock, 'text-ui'))
  })
})
