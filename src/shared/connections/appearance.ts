import {
  DEFAULT_WORKSPACE_TINT,
  WORKSPACE_COLOR_STYLES,
  WORKSPACE_TINT_MAX,
  WORKSPACE_TINT_MIN,
  type AppearanceConfig,
  type SavedConnection,
  type WorkspaceColorConfig
} from '../types/connection'
import { isWarningBarColor } from './warning-bar-color'

/**
 * `workspaceColor` of a file written before it existed, from its `tintWorkspace` boolean:
 * true becomes a tint at the default strength, anything else none.
 */
export function workspaceColorFromLegacy(tintWorkspace: unknown): WorkspaceColorConfig {
  return { style: tintWorkspace === true ? 'tint' : 'none', strength: DEFAULT_WORKSPACE_TINT }
}

export function isWorkspaceTintStrength(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= WORKSPACE_TINT_MIN &&
    value <= WORKSPACE_TINT_MAX
  )
}

export function isWorkspaceColorConfig(value: unknown): value is WorkspaceColorConfig {
  if (typeof value !== 'object' || value === null) return false
  const o = value as Record<string, unknown>
  return (
    (WORKSPACE_COLOR_STYLES as readonly unknown[]).includes(o['style']) &&
    isWorkspaceTintStrength(o['strength'])
  )
}

/**
 * Lenient counterpart of the validation in main, for the renderer: fills the newer
 * appearance fields when they are missing or invalid (old data, a main process older than
 * the renderer) so that no component meets an incomplete appearance. `workspaceColor` is
 * migrated from `tintWorkspace` like on load; the warning bar colour defaults to the
 * environment's.
 */
export function normalizeAppearance(appearance: AppearanceConfig): AppearanceConfig {
  const raw = appearance as unknown as Record<string, unknown>
  const workspaceColor = isWorkspaceColorConfig(raw['workspaceColor'])
    ? appearance.workspaceColor
    : workspaceColorFromLegacy(raw['tintWorkspace'])
  const warningBarColor = isWarningBarColor(raw['warningBarColor'])
    ? appearance.warningBarColor
    : 'environment'
  if (workspaceColor === appearance.workspaceColor && warningBarColor === raw['warningBarColor']) {
    return appearance
  }
  const { tintWorkspace: _legacy, ...rest } = raw
  return { ...(rest as unknown as AppearanceConfig), workspaceColor, warningBarColor }
}

/** `normalizeAppearance` applied to a saved connection (same object when nothing changes). */
export function normalizeSavedConnection(connection: SavedConnection): SavedConnection {
  const appearance = normalizeAppearance(connection.config.appearance)
  return appearance === connection.config.appearance
    ? connection
    : { ...connection, config: { ...connection.config, appearance } }
}
