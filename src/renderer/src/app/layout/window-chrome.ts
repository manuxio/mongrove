import { useEffect, type RefObject } from 'react'
import { useAppMode } from '../../platform/mode'

/**
 * How the TopBar doubles as the window's title bar (features/frameless-window.md):
 * - `overlay`: Windows and Linux desktop; the OS caption buttons are drawn over its right
 *   end;
 * - `traffic-lights`: macOS desktop; the traffic lights sit at its left end;
 * - `none`: server mode (the browser draws its own frame) or another platform.
 */
export type WindowChrome = 'overlay' | 'traffic-lights' | 'none'

export function windowChromeOf(
  mode: 'desktop' | 'server',
  platform: string | undefined
): WindowChrome {
  if (mode !== 'desktop') return 'none'
  if (platform === 'win32' || platform === 'linux') return 'overlay'
  if (platform === 'darwin') return 'traffic-lights'
  return 'none'
}

export function useWindowChrome(): WindowChrome {
  return useAppMode((state) => windowChromeOf(state.mode, state.platform))
}

type Rgba = [number, number, number, number]

/** Parses a computed `rgb()` / `rgba()` colour (either syntax); null for anything else. */
export function parseRgba(value: string): Rgba | null {
  const match = /^rgba?\(([^)]*)\)$/.exec(value.trim())
  if (!match?.[1]) return null
  const parts = match[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number)
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
  const [r = 0, g = 0, b = 0, a = 1] = parts
  return [r, g, b, a]
}

/**
 * `base` seen through the translucent `layers`, in order (the dialog overlays drawn over the
 * header), as an opaque `rgb()`: the caption buttons are native and cannot be dimmed by CSS.
 */
export function compositeColor(base: string, layers: readonly string[]): string {
  const parsed = parseRgba(base)
  if (!parsed) return base
  let [r, g, b] = parsed
  for (const layer of layers) {
    const over = parseRgba(layer)
    if (!over) continue
    const [lr, lg, lb, la] = over
    r = lr * la + r * (1 - la)
    g = lg * la + g * (1 - la)
    b = lb * la + b * (1 - la)
  }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
}

/**
 * The colours and height the caption-button overlay must take to match the header, dimmed
 * like the header when dialog overlays (`[data-mg-overlay]`) cover the window.
 */
export function titleBarColorsOf(header: HTMLElement): {
  color: string
  symbolColor: string
  height: number
} {
  const style = getComputedStyle(header)
  const layers = [...document.querySelectorAll('[data-mg-overlay]')].map(
    (overlay) => getComputedStyle(overlay).backgroundColor
  )
  return {
    color: compositeColor(style.backgroundColor, layers),
    symbolColor: compositeColor(style.color, layers),
    height: header.clientHeight
  }
}

/**
 * Keeps the caption-button overlay in the header's colours and height: on mount and whenever
 * <html> changes (theme class, accent, interface text size), a dialog opens or closes (its
 * overlay dims the header) or the window resizes (page zoom).
 * Only with the `overlay` chrome; repeated identical values are not sent.
 */
export function useTitleBarColors(
  header: RefObject<HTMLElement | null>,
  chrome: WindowChrome
): void {
  useEffect(() => {
    if (chrome !== 'overlay') return
    let last = ''
    const report = (): void => {
      const element = header.current
      if (!element) return
      const colors = titleBarColorsOf(element)
      const key = `${colors.color}|${colors.symbolColor}|${colors.height}|${window.devicePixelRatio}`
      if (key === last) return
      last = key
      window.api.windows.setTitleBarColors(colors).catch(() => {
        // The overlay keeps its previous colours; nothing else depends on it.
        last = ''
      })
    }
    report()
    const observer = new MutationObserver(report)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme']
    })
    // Dialogs are portalled into <body>: their overlay appears and goes with the portal.
    const dialogs = new MutationObserver(report)
    dialogs.observe(document.body, { childList: true })
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      dialogs.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [header, chrome])
}
