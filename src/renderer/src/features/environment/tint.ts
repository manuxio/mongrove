/**
 * Workspace colour (PROJECT.md §13). With the `tint` style one see-through gradient layer
 * covers the whole window; at its strongest point it is the layer colour at
 * `--tint-strength` opacity (see app/styles.css; every other stop is more transparent).
 *
 * The layer colour is the connection colour made vivid: the same hue and lightness at the
 * highest chroma sRGB allows (`vividTint`), so close hues (red and orange) stay apart even
 * when the tint is faint. In the light theme the layer is blended with `multiply`: what
 * shows is a light version of the hue (white multiplied towards it), and dark text stays
 * dark instead of being washed out, so the tint can be stronger at the same contrast. The
 * dark theme blends normally (multiplying a dark surface would hide the tint).
 *
 * The layer tints text and background alike, so this module composites both, as the
 * browser does, to cap the connection's strength so that every text colour stays at
 * >= 4.5:1 on the chrome and on the tab content, in both themes, and builds the CSS
 * variables shared by the real workspace and the preview in the connection manager.
 */
import type { WorkspaceColorStyle } from '@shared/types/connection'

/** Minimum contrast for normal text (WCAG 2.x AA). */
export const MIN_CONTRAST = 4.5

/** How the tint layer is composited (CSS `mix-blend-mode` of the layer). */
export type TintBlend = 'normal' | 'multiply'

/**
 * Theme backgrounds under the layer (chrome panel, tab content surface), the text colours
 * drawn on them (app/styles.css) and the layer's blend mode.
 */
export const CHROME_THEMES = {
  light: {
    panel: '#fafbfb',
    surface: '#ffffff',
    texts: ['#1b1f23', '#57606a', '#b42318', '#8a5000', '#1a7346'],
    blend: 'multiply'
  },
  dark: {
    panel: '#14181b',
    surface: '#111417',
    texts: ['#e6e9ec', '#9aa4ae', '#ff7066', '#f0b45b', '#4cc38a'],
    blend: 'normal'
  }
} as const satisfies Record<
  string,
  { panel: string; surface: string; texts: readonly string[]; blend: TintBlend }
>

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

/** `tint` at `alpha` (0..1) composited over `base`, as the browser does (in sRGB). */
export function overlay(tint: Rgb, alpha: number, base: Rgb): Rgb {
  return [0, 1, 2].map((i) => tint[i]! * alpha + base[i]! * (1 - alpha)) as Rgb
}

/**
 * `tint` at `alpha` blended with `mix-blend-mode: multiply` over an opaque `base`:
 * `(1 - alpha) * base + alpha * base * tint`, per channel.
 */
export function multiplyOverlay(tint: Rgb, alpha: number, base: Rgb): Rgb {
  return [0, 1, 2].map((i) => base[i]! * (1 - alpha + alpha * tint[i]!)) as Rgb
}

function composite(blend: TintBlend, tint: Rgb, alpha: number, base: Rgb): Rgb {
  return blend === 'multiply' ? multiplyOverlay(tint, alpha, base) : overlay(tint, alpha, base)
}

function inGamut(lab: Rgb): boolean {
  const [L, a, b] = lab
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
  return linear.every((v) => v >= -1e-6 && v <= 1 + 1e-6)
}

const toHex = (rgb: Rgb): string =>
  '#' +
  rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')

/**
 * The colour of the tint layer: `hex` with the same OKLab hue and lightness at the highest
 * chroma inside sRGB (never less than its own). Already vivid colours are unchanged; greys
 * stay grey. Null for an invalid colour.
 */
export function vividTint(hex: string): string | null {
  const rgb = parseHex(hex)
  if (!rgb) return null
  const [L, a, b] = srgbToOklab(rgb)
  const chroma = Math.hypot(a, b)
  if (chroma < 1e-4) return toHex(rgb)
  const at = (c: number): Rgb => [L, (a / chroma) * c, (b / chroma) * c]
  let low = chroma
  let high = 0.5
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2
    if (inGamut(at(mid))) low = mid
    else high = mid
  }
  return toHex(oklabToSrgb(at(low)))
}

export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * Lowest contrast between the theme's text colours and its backgrounds (panel, surface),
 * both under the tint layer (the vivid colour of `tintHex`, blended as the theme does) at
 * `strength` opacity.
 */
export function minChromeContrast(tintHex: string, strength: number, theme: ChromeTheme): number {
  const vivid = vividTint(tintHex)
  const tint = vivid === null ? null : parseHex(vivid)
  const { panel, surface, texts, blend } = CHROME_THEMES[theme]
  if (!tint) return 0
  const tinted = (hex: string): Rgb => composite(blend, tint, strength, parseHex(hex) ?? [0, 0, 0])
  return Math.min(
    ...[panel, surface].flatMap((bg) =>
      texts.map((text) => contrastRatio(tinted(text), tinted(bg)))
    )
  )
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
 * when that theme would drop below 4.5:1. Zero for an invalid colour. Red is capped the
 * most in the light theme: the danger text is red too, and multiplying by red darkens its
 * background more than the text.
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
    '--tint-layer': vividTint(color) ?? color,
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
