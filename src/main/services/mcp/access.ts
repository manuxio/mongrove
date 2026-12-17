/**
 * Effective MCP access (features/mcp-server.md, "Permissions"): the most restrictive of the
 * user's access, the connection's MCP level and exposed databases, and the token's
 * restrictions. Shared by the desktop principal (the user has everything) and server mode.
 */
import { randomUUID } from 'node:crypto'
import type { AccessLevel } from '@shared/types/auth'
import type { ConnectionConfig } from '@shared/types/connection'
import { defaultMcpSettings, type McpConnectionSettings, type McpLevel } from '@shared/types/mcp'
import type { McpAccess, McpCaller, McpPrincipal } from './types'

/** What a token allows on top of the user's access. */
export interface McpTokenRestriction {
  /** Only these connections; null = all. */
  connectionIds: string[] | null
  readOnly: boolean
}

export const NO_TOKEN_RESTRICTION: McpTokenRestriction = { connectionIds: null, readOnly: false }

const RANK: Record<McpLevel, number> = { hidden: 0, read: 1, readwrite: 2 }

/** The lower of two levels. */
export function lowerLevel(a: McpLevel, b: McpLevel): McpLevel {
  return RANK[a] <= RANK[b] ? a : b
}

/** The connection's MCP settings, defaults (hidden) when never set. */
export function mcpSettingsOf(config: ConnectionConfig): McpConnectionSettings {
  const settings = config.mcp ?? defaultMcpSettings()
  return config.appearance.environment === 'production' && !settings.confirmWrites
    ? { ...settings, confirmWrites: true }
    : settings
}

/**
 * Combines the three sources. `userAccess` null = the user has no access to the connection.
 * Returns null when the result is hidden.
 */
export function combineAccess(
  config: ConnectionConfig,
  userAccess: AccessLevel | null,
  token: McpTokenRestriction = NO_TOKEN_RESTRICTION
): McpAccess | null {
  if (userAccess === null) return null
  if (token.connectionIds !== null && !token.connectionIds.includes(config.id)) return null
  const settings = mcpSettingsOf(config)
  const level = lowerLevel(
    lowerLevel(settings.level, userAccess),
    token.readOnly ? 'read' : 'readwrite'
  )
  if (level === 'hidden') return null
  return {
    connectionId: config.id,
    name: config.name,
    environment: config.appearance.environment,
    color: config.appearance.color,
    level,
    databases: { mode: settings.databases.mode, names: [...settings.databases.names] },
    confirmWrites: settings.confirmWrites,
    // Settings saved before the switch existed have no field: off.
    queryHistory: settings.queryHistory === true
  }
}

/** A principal computed from a live list of configurations (re-read on every call). */
export function createPrincipal(
  caller: McpCaller,
  configs: () => readonly ConnectionConfig[],
  userAccess: (connectionId: string) => AccessLevel | null,
  token: () => McpTokenRestriction | null = () => NO_TOKEN_RESTRICTION
): McpPrincipal {
  const accessOf = (config: ConnectionConfig): McpAccess | null => {
    const restriction = token()
    // A revoked or expired token sees nothing.
    if (restriction === null) return null
    return combineAccess(config, userAccess(config.id), restriction)
  }
  return {
    caller,
    connectionIds: () =>
      configs()
        .filter((config) => accessOf(config) !== null)
        .map((config) => config.id),
    effectiveAccess: (connectionId) => {
      const config = configs().find((c) => c.id === connectionId)
      return config ? accessOf(config) : null
    }
  }
}

/**
 * The desktop app's principal: the user owns every connection, so only the connection's MCP
 * settings restrict access. (Desktop transports are not wired yet.)
 */
export function createDesktopPrincipal(
  configs: () => readonly ConnectionConfig[],
  client: string
): McpPrincipal {
  return createPrincipal(
    {
      sub: null,
      client,
      tokenKind: 'desktop',
      // Per principal (one session), never the self-reported name alone.
      trustKey: `desktop:${randomUUID()}:${client}`
    },
    configs,
    () => 'readwrite'
  )
}
