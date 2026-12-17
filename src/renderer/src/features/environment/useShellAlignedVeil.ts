import { useLayoutEffect, type RefObject } from 'react'

/** The element whose box the workspace tint gradient is drawn on (app/styles.css). */
const SHELL_SELECTOR = "[data-workspace-part='shell']"

/**
 * Gives a `data-workspace-part="content"` element the geometry of its window (the closest
 * shell: the app or the appearance preview) as `--mg-ws-veil-*` variables, in px relative to
 * the element, so the tint veil drawn over it continues the chrome's gradient without a seam.
 * Follows resizes of both boxes (window, sidebar, history panel).
 */
export function useShellAlignedVeil(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current
    const shell = element?.closest<HTMLElement>(SHELL_SELECTOR)
    if (!element || !shell) return
    const update = (): void => {
      const s = shell.getBoundingClientRect()
      const e = element.getBoundingClientRect()
      element.style.setProperty('--mg-ws-veil-x', `${s.left - e.left}px`)
      element.style.setProperty('--mg-ws-veil-y', `${s.top - e.top}px`)
      element.style.setProperty('--mg-ws-veil-w', `${s.width}px`)
      element.style.setProperty('--mg-ws-veil-h', `${s.height}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    observer.observe(shell)
    return () => observer.disconnect()
  }, [ref])
}
