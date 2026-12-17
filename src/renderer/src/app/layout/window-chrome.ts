import { useEffect, type RefObject } from 'react'
import { useAppMode } from '../../platform/mode'

/**
 * How the TopBar doubles as the window's title bar (features/frameless-window.md):
 * - `overlay`: Windows and Linux desktop; the OS caption buttons are drawn over its right
 *   end and the application menu opens from a menu button;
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

/** The colours and height the caption-button overlay must take to match the header. */
export function titleBarColorsOf(header: HTMLElement): {
  color: string
  symbolColor: string
  height: number
} {
  const style = getComputedStyle(header)
  return { color: style.backgroundColor, symbolColor: style.color, height: header.clientHeight }
}

/**
 * Keeps the caption-button overlay in the header's colours and height: on mount and whenever
 * <html> changes (theme class, accent, interface text size) or the window resizes (page zoom).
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
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [header, chrome])
}

/** Opens the application menu just under `button`. */
export function showAppMenuUnder(button: HTMLElement): void {
  const rect = button.getBoundingClientRect()
  window.api.windows
    .showAppMenu({ x: Math.max(0, rect.left), y: Math.max(0, rect.bottom) })
    .catch(() => {
      // No menu to show (it is rebuilt on a language change): nothing to do.
    })
}
