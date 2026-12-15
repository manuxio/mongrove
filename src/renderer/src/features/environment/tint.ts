/**
 * Workspace colour (PROJECT.md §13). With the `tint` style the chrome gets soft gradients
 * from the connection colour whose strongest point is
 * `color-mix(in oklab, var(--tint) var(--tint-strength), var(--mg-panel))` (see
 * app/styles.css; every other stop mixes less colour). This module reproduces that mix to
 * cap the connection's strength so that every text colour used on the chrome stays at
 * >= 4.5:1 in both themes, and builds the CSS variables shared by the real workspace and
 * the preview in the connection manager.
 */
import type { WorkspaceColorStyle } from '@shared/types/connection'

/** Minimum contrast for normal text (WCAG 2.x AA). */
export const MIN_CONTRAST = 4.5

/** Theme tokens the chrome mixes with and the text colours drawn on it (app/styles.css). */
export const CHROME_THEMES = {
  light: {
    panel: '#fafbfb',
    texts: ['#1b1f23', '#57606a', '#b42318', '#8a5000', '#1a7346']
  },
  dark: {
    panel: '#14181b',
    texts: ['#e6e9ec', '#9aa4ae', '#ff7066', '#f0b45b', '#4cc38a']
  }
} as const

export type ChromeTheme = keyof typeof CHROME_THEMES

type Rgb = [number, number, number]

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m?.[1]) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as Rgb
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function fromLinear(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.min(1, Math.max(0, v))
}

function srgbToOklab([r, g, b]: Rgb): Rgb {
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

function oklabToSrgb([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ]
}

/** `color-mix(in oklab, tint <strength>, base)`, strength in 0..1. */
export function mixOklab(tint: Rgb, strength: number, base: Rgb): Rgb {
  const t = srgbToOklab(tint)
  const b = srgbToOklab(base)
  return oklabToSrgb([0, 1, 2].map((i) => t[i]! * strength + b[i]! * (1 - strength)) as Rgb)
}

export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Lowest contrast between the theme's chrome text colours and the tinted chrome. */
export function minChromeContrast(tintHex: string, strength: number, theme: ChromeTheme): number {
  const tint = parseHex(tintHex)
  const { panel, texts } = CHROME_THEMES[theme]
  const base = parseHex(panel)
  if (!tint || !base) return 0
  const bg = mixOklab(tint, strength, base)
  return Math.min(...texts.map((hex) => contrastRatio(parseHex(hex) ?? [0, 0, 0], bg)))
}

/**
 * Highest strength (whole percent, as 0..1, at most `upToPercent`) that keeps every chrome
 * text >= 4.5:1.
 */
export function maxSafeStrength(tintHex: string, theme: ChromeTheme, upToPercent = 100): number {
  for (let percent = Math.min(100, Math.round(upToPercent)); percent > 0; percent--) {
    if (minChromeContrast(tintHex, percent / 100, theme) >= MIN_CONTRAST) return percent / 100
  }
  return 0
}

/**
 * The strength (0..1) to use for a colour in each theme: the requested percentage, lowered
 * when that theme would drop below 4.5:1. Zero for an invalid colour. The light theme has
 * less headroom (its darkest muted/status texts start at 5.65:1 on the plain chrome, the
 * dark theme's at 6.60:1), so it is capped lower.
 */
export function tintStrengthsFor(
  tintHex: string,
  requestedPercent: number
): Record<ChromeTheme, number> {
  if (!parseHex(tintHex)) return { light: 0, dark: 0 }
  return {
    light: maxSafeStrength(tintHex, 'light', requestedPercent),
    dark: maxSafeStrength(tintHex, 'dark', requestedPercent)
  }
}

const percent = (value: number): string => `${Math.round(value * 100)}%`

/**
 * CSS custom properties for a workspace colour, set together with the
 * `data-workspace-color` attribute (the style) on the element that scopes it: <html> for
 * the real workspace, the mock window in Settings for the preview. app/styles.css turns the
 * attribute into the line, the frame or the chrome tint.
 */
export function workspaceColorVars(
  color: string,
  style: WorkspaceColorStyle,
  strengthPercent: number
): Record<string, string> {
  const strengths =
    style === 'tint' ? tintStrengthsFor(color, strengthPercent) : { light: 0, dark: 0 }
  return {
    '--tint': color,
    '--tint-strength-light': percent(strengths.light),
    '--tint-strength-dark': percent(strengths.dark)
  }
}

/**
 * The workspace colour style actually drawn: with the warning bar shown, the bar already
 * marks the workspace, so the line and border styles are not drawn (the tint still is).
 */
export function effectiveWorkspaceStyle<S extends string>(
  style: S,
  warningBarShown: boolean
): S | 'none' {
  return warningBarShown && (style === 'line' || style === 'border') ? 'none' : style
}
