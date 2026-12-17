/**
 * Pure helpers of Administration › MCP and the token form: per-connection settings changes
 * and token validation.
 */
import type { ConnectionConfig, Environment } from '@shared/types/connection'
import {
  MCP_SYSTEM_DATABASES,
  MCP_TOKEN_NAME_MAX,
  defaultMcpSettings,
  type McpConnectionSettings,
  type McpLevel
} from '@shared/types/mcp'

/** Expiry choices of a new personal token, in days. */
export const TOKEN_EXPIRY_DAYS = [30, 90, 180, 365] as const

export function settingsOf(config: Pick<ConnectionConfig, 'mcp'>): McpConnectionSettings {
  return config.mcp ?? defaultMcpSettings()
}

/** Production connections always confirm writes. */
function normalize(
  settings: McpConnectionSettings,
  environment: Environment
): McpConnectionSettings {
  return environment === 'production' ? { ...settings, confirmWrites: true } : settings
}

export function withLevel(
  settings: McpConnectionSettings,
  level: McpLevel,
  environment: Environment
): McpConnectionSettings {
  return normalize({ ...settings, level }, environment)
}

/** Raising a production connection to read and write needs its name typed. */
export function needsConfirmName(environment: Environment, from: McpLevel, to: McpLevel): boolean {
  return environment === 'production' && to === 'readwrite' && from !== 'readwrite'
}

export function withDatabaseMode(
  settings: McpConnectionSettings,
  mode: 'all' | 'selected'
): McpConnectionSettings {
  return { ...settings, databases: { ...settings.databases, mode } }
}

/** Ticks or unticks database names (kept sorted and unique). */
export function withDatabases(
  settings: McpConnectionSettings,
  names: readonly string[],
  selected: boolean
): McpConnectionSettings {
  const set = new Set(settings.databases.names)
  for (const name of names) {
    if (selected) set.add(name)
    else set.delete(name)
  }
  return { ...settings, databases: { ...settings.databases, names: [...set].sort() } }
}

export function withConfirmWrites(
  settings: McpConnectionSettings,
  confirmWrites: boolean,
  environment: Environment
): McpConnectionSettings {
  return normalize({ ...settings, confirmWrites }, environment)
}

/** Lets `query_history` read the user's queries on the connection (desktop only). */
export function withQueryHistory(
  settings: McpConnectionSettings,
  queryHistory: boolean
): McpConnectionSettings {
  return { ...settings, queryHistory }
}

/** Database names a user may tick by hand (MongoDB's rules, as the server checks them). */
export function isValidDatabaseName(name: string): boolean {
  return name.length > 0 && name.length <= 64 && !/[/\\. "$\0]/.test(name)
}

/** Names listed in the popover: the server's databases, the ticked ones and the system ones. */
export function popoverDatabases(
  listed: readonly string[],
  settings: McpConnectionSettings
): { user: string[]; system: string[] } {
  const all = new Set([...listed, ...settings.databases.names])
  const user = [...all].filter((name) => !MCP_SYSTEM_DATABASES.includes(name)).sort()
  return { user, system: [...MCP_SYSTEM_DATABASES] }
}

/** Ticked non-system databases (what "Selected · N" counts). */
export function selectedCount(settings: McpConnectionSettings): number {
  return settings.databases.names.length
}

export type TokenNameError = 'required' | 'tooLong'

export function tokenNameError(name: string): TokenNameError | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'required'
  if (trimmed.length > MCP_TOKEN_NAME_MAX) return 'tooLong'
  return null
}

/** True when the token's validity has ended. */
export function isExpired(expiresAt: string, now: number): boolean {
  const at = Date.parse(expiresAt)
  return !Number.isNaN(at) && at <= now
}
