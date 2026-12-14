import { useEffect } from 'react'
import { tintStrengthsFor } from './tint'
import { useActiveConnectionAppearance } from './useActiveConnectionAppearance'

const percent = (value: number): string => `${Math.round(value * 100)}%`

/**
 * Tints the window chrome with the active tab's connection colour when that connection has
 * "tint workspace" on (§13). Sets `--tint` and the per-theme strengths read by
 * app/styles.css on <html>; removes them otherwise.
 */
export function useWorkspaceTint(): void {
  const active = useActiveConnectionAppearance()
  const color = active?.appearance.tintWorkspace ? active.appearance.color : null

  useEffect(() => {
    const style = document.documentElement.style
    if (!color) return
    const strengths = tintStrengthsFor(color)
    style.setProperty('--tint', color)
    style.setProperty('--tint-strength-light', percent(strengths.light))
    style.setProperty('--tint-strength-dark', percent(strengths.dark))
    return () => {
      style.removeProperty('--tint')
      style.removeProperty('--tint-strength-light')
      style.removeProperty('--tint-strength-dark')
    }
  }, [color])
}
