import { useEffect } from 'react'
import { DEFAULT_WORKSPACE_COLOR_SETTINGS } from '@shared/types/settings'
import { useSettingsStore } from '../settings/settings-store'
import { workspaceColorVars } from './tint'
import { useActiveConnectionAppearance } from './useActiveConnectionAppearance'

/** Attribute on <html> read by app/styles.css: the workspace colour style in use. */
export const WORKSPACE_COLOR_ATTRIBUTE = 'data-workspace-color'

/**
 * Shows the active tab's connection colour in the workspace (§13) when that connection has
 * "show this colour in the workspace" on, in the style chosen in Settings › Appearance
 * (line, border or tint). Sets `data-workspace-color` and the `--tint*` variables on <html>;
 * removes them otherwise.
 */
export function useWorkspaceColor(): void {
  const active = useActiveConnectionAppearance()
  const color = active?.appearance.tintWorkspace ? active.appearance.color : null
  const setting = useSettingsStore(
    (state) => state.settings?.workspaceColor ?? DEFAULT_WORKSPACE_COLOR_SETTINGS
  )
  const { style, strength } = setting

  useEffect(() => {
    useSettingsStore.getState().ensureLoaded()
  }, [])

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
