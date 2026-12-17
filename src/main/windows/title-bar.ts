import type { BrowserWindowConstructorOptions, TitleBarOverlayOptions } from 'electron'
import type { UiScale } from '@shared/types/settings'

/**
 * The app window's title bar (features/frameless-window.md). Electron-free, so it is unit
 * tested: the native title bar is hidden and the renderer's TopBar takes its place. On
 * Windows and Linux the OS caption buttons are drawn over the TopBar's right end (title
 * bar overlay); on macOS the traffic lights stay, centred in the TopBar.
 */

export type TitleBarTheme = 'light' | 'dark'

/** TopBar background (`--mg-chrome` = `--mg-panel`) and text (`--mg-fg`), per theme. */
export const TITLE_BAR_COLORS: Record<TitleBarTheme, { color: string; symbolColor: string }> = {
  light: { color: '#fafbfb', symbolColor: '#1b1f23' },
  dark: { color: '#14181b', symbolColor: '#e6e9ec' }
}

/**
 * Height of the TopBar inside its 1 px bottom border, per interface text size: the bar is
 * 3 rem and the root font size is 12/13, 13/13 or 14/13 of 16 px (app/theme.ts).
 */
export const TITLE_BAR_HEIGHT: Record<UiScale, number> = {
  small: Math.round((48 * 12) / 13) - 1,
  default: 47,
  large: Math.round((48 * 14) / 13) - 1
}

/** Accepted overlay heights in window pixels (after the page zoom). */
export const MIN_TITLE_BAR_HEIGHT = 16
export const MAX_TITLE_BAR_HEIGHT = 160

/** macOS traffic lights (14 px high with their hit area), centred in the default 48 px TopBar. */
export const TRAFFIC_LIGHT_POSITION = { x: 16, y: 17 } as const

/** Platforms whose caption buttons are drawn by the title bar overlay. */
export function usesTitleBarOverlay(platform: string): boolean {
  return platform === 'win32' || platform === 'linux'
}

export type TitleBarWindowOptions = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'titleBarOverlay' | 'trafficLightPosition'
>

/** The BrowserWindow options that hide the native title bar on `platform`. */
export function titleBarWindowOptions(
  platform: string,
  theme: TitleBarTheme,
  uiScale: UiScale
): TitleBarWindowOptions {
  if (platform === 'darwin') {
    return { titleBarStyle: 'hidden', trafficLightPosition: { ...TRAFFIC_LIGHT_POSITION } }
  }
  if (usesTitleBarOverlay(platform)) {
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...TITLE_BAR_COLORS[theme], height: TITLE_BAR_HEIGHT[uiScale] }
    }
  }
  // Any other platform keeps its native frame.
  return {}
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const RGB = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(\d*\.?\d+)\s*)?\)$/i

const hexByte = (value: number): string => value.toString(16).padStart(2, '0')

/**
 * A colour from the renderer as `#rrggbb`, or null when it is not an opaque `#rgb`,
 * `#rrggbb`, `rgb(r, g, b)` or `rgba(r, g, b, 1)` (the overlay has no transparency).
 */
export function parseTitleBarColor(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null
  const text = value.trim()
  const hex = HEX.exec(text)?.[1]
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
    return `#${full.toLowerCase()}`
  }
  const rgb = RGB.exec(text)
  if (!rgb) return null
  const channels = [rgb[1], rgb[2], rgb[3]].map(Number)
  if (channels.some((channel) => channel > 255)) return null
  if (rgb[4] !== undefined && Number(rgb[4]) !== 1) return null
  return `#${channels.map(hexByte).join('')}`
}

/** The overlay for a validated request: the CSS height times the page zoom, bounded. */
export function titleBarOverlay(
  colors: { color: string; symbolColor: string; height: number },
  zoomFactor: number
): TitleBarOverlayOptions {
  const zoom = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  const height = Math.min(
    MAX_TITLE_BAR_HEIGHT,
    Math.max(MIN_TITLE_BAR_HEIGHT, Math.round(colors.height * zoom))
  )
  return { color: colors.color, symbolColor: colors.symbolColor, height }
}
