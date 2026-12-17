/**
 * Chart colours from the app theme (features/query-charts.md, "Colours and readability").
 * The categorical palettes are validated for each theme and used in this fixed order, never
 * cycled; the heatmap uses one blue hue (light → dark on the light theme, dark → light on the
 * dark one). Everything else (text, axes, grid, tooltip) comes from the `--mg-*` tokens.
 */
import { useEffect, useState } from 'react'

export interface ChartTheme {
  dark: boolean
  fg: string
  fgMuted: string
  border: string
  borderStrong: string
  popover: string
  surface: string
  accentSubtle: string
  font: string
  /** Categorical colours, in order. */
  palette: readonly string[]
  /** *Other*: a neutral grey. */
  other: string
  /** Heatmap ramp, low → high. */
  heat: readonly string[]
}

export const LIGHT_PALETTE = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647'
] as const

export const DARK_PALETTE = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263'
] as const

const LIGHT_HEAT = ['#e8f1fc', '#8dbcf0', '#257de0', '#0f4a8f'] as const
const DARK_HEAT = ['#18283a', '#1f5a9c', '#338ced', '#a9d0fa'] as const

/** Fallbacks (tests, or tokens not yet loaded). */
const FALLBACK = {
  light: {
    fg: '#1b1f23',
    fgMuted: '#57606a',
    border: '#e3e6e9',
    borderStrong: '#c9ced4',
    popover: '#ffffff',
    surface: '#ffffff',
    accentSubtle: '#e1f3ea'
  },
  dark: {
    fg: '#e6e9ec',
    fgMuted: '#9aa4ae',
    border: '#272d33',
    borderStrong: '#39414a',
    popover: '#1a1f24',
    surface: '#111417',
    accentSubtle: '#17392c'
  }
}

export function chartTheme(dark: boolean, read: (token: string) => string = () => ''): ChartTheme {
  const fallback = dark ? FALLBACK.dark : FALLBACK.light
  const token = (name: string, value: string): string => read(name).trim() || value
  const fgMuted = token('--mg-fg-muted', fallback.fgMuted)
  return {
    dark,
    fg: token('--mg-fg', fallback.fg),
    fgMuted,
    border: token('--mg-border', fallback.border),
    borderStrong: token('--mg-border-strong', fallback.borderStrong),
    popover: token('--mg-popover', fallback.popover),
    surface: token('--mg-surface', fallback.surface),
    accentSubtle: token('--mg-accent-subtle', fallback.accentSubtle),
    font: token('--font-sans', 'system-ui, sans-serif'),
    palette: dark ? DARK_PALETTE : LIGHT_PALETTE,
    other: fgMuted,
    heat: dark ? DARK_HEAT : LIGHT_HEAT
  }
}

function readTheme(): ChartTheme {
  const root = document.documentElement
  const style = getComputedStyle(root)
  return chartTheme(root.classList.contains('dark'), (name) => style.getPropertyValue(name))
}

/** The chart theme, rebuilt when the app theme or accent changes (class / style on <html>). */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState(readTheme)
  useEffect(() => {
    // Same colours: keep the same object (a new one redraws the chart).
    const observer = new MutationObserver(() =>
      setTheme((current) => {
        const next = readTheme()
        return JSON.stringify(next) === JSON.stringify(current) ? current : next
      })
    )
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme']
    })
    return () => observer.disconnect()
  }, [])
  return theme
}
