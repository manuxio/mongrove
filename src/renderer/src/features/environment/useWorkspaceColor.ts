import { useEffect } from 'react'
import { effectiveWorkspaceStyle, workspaceColorVars } from './tint'
import { useActiveConnectionAppearance } from './useActiveConnectionAppearance'

/** Attribute on <html> read by app/styles.css: the workspace colour style in use. */
export const WORKSPACE_COLOR_ATTRIBUTE = 'data-workspace-color'

/**
 * Shows the active tab's connection colour in the workspace (§13) in that connection's
 * style (line, border or tint); switching to a tab of another connection switches style.
 * Sets `data-workspace-color` and the `--tint*` variables on <html>; removes them when the
 * connection has no colour or the style is none.
 */
export function useWorkspaceColor(): void {
  const appearance = useActiveConnectionAppearance()?.appearance
  const color = appearance?.color ?? null
  const style = effectiveWorkspaceStyle(
    appearance?.workspaceColor.style ?? 'none',
    appearance?.warningBar.enabled ?? false
  )
  const strength = appearance?.workspaceColor.strength ?? 0

  useEffect(() => {
    if (!color || style === 'none') return
    const root = document.documentElement
    const vars = workspaceColorVars(color, style, strength)
    root.setAttribute(WORKSPACE_COLOR_ATTRIBUTE, style)
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
    return () => {
      root.removeAttribute(WORKSPACE_COLOR_ATTRIBUTE)
      for (const name of Object.keys(vars)) root.style.removeProperty(name)
    }
  }, [color, style, strength])
}
