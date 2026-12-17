/**
 * MCP server (features/mcp-server.md): per-connection settings, personal access tokens,
 * OAuth grants, write confirmations and the activity log, shared by main, the server and the
 * renderer.
 */

/** How MCP clients see a connection. Hidden by default. */
export type McpLevel = 'hidden' | 'read' | 'readwrite'

export const MCP_LEVELS: readonly McpLevel[] = ['hidden', 'read', 'readwrite']

/** Databases that `all` never includes unless ticked explicitly. */
export const MCP_SYSTEM_DATABASES: readonly string[] = ['admin', 'local', 'config']

/**
 * Databases exposed on a connection:
 * - `all`: every database, including those created later, except `admin`, `local` and
 *   `config` unless they are listed in `names`;
 * - `selected`: only the databases listed in `names`.
 */
export interface McpDatabaseScope {
  mode: 'all' | 'selected'
  names: string[]
}

/** The MCP settings of one connection, stored with its configuration (`ConnectionConfig.mcp`). */
export interface McpConnectionSettings {
  level: McpLevel
  databases: McpDatabaseScope
  /** Ask the user before every write. Always true on production connections. */
  confirmWrites: boolean
  /**
   * Lets MCP clients read the user's recent queries on this connection (`query_history`,
   * desktop only). Off by default: queries may contain sensitive values. Missing (settings
   * saved before the switch existed) reads as off.
   */
  queryHistory?: boolean
}

/** Most databases a scope may list. */
export const MAX_MCP_DATABASES = 500

/** The settings of a connection that was never exposed. */
export function defaultMcpSettings(): McpConnectionSettings {
  return {
    level: 'hidden',
    databases: { mode: 'selected', names: [] },
    confirmWrites: true,
    queryHistory: false
  }
}

/** Whether `database` is exposed by `scope` (see `McpDatabaseScope`). */
export function isDatabaseExposed(scope: McpDatabaseScope, database: string): boolean {
  if (scope.names.includes(database)) return true
  if (scope.mode === 'selected') return false
  return !MCP_SYSTEM_DATABASES.includes(database)
}

// ---------------------------------------------------------------------------------------
// Server mode: status, tokens, grants

/** What the user menu › MCP page shows. */
export interface McpStatus {
  /** The admin switch. */
  enabled: boolean
  /** `<public URL>/mcp`. */
  endpointUrl: string
  /** True when the public URL is https (OAuth clients need it, except on localhost). */
  secure: boolean
}

/** Longest personal token lifetime, and the default one. */
export const MCP_TOKEN_MAX_DAYS = 365
export const MCP_TOKEN_DEFAULT_DAYS = 90
export const MCP_TOKEN_NAME_MAX = 100
/** Prefix of every personal access token value. */
export const MCP_TOKEN_PREFIX = 'mgv_pat_'

/** A personal access token as listed (never its value). */
export interface McpTokenInfo {
  id: string
  /** Owner `sub`. */
  sub: string
  name: string
  /** ISO-8601. */
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  /** MCP client of the last use (the `clientInfo` it reported, or its User-Agent). */
  lastUsedBy: string | null
  /** Only these connections; null = every connection the user may use. */
  connectionIds: string[] | null
  readOnly: boolean
  /** The last 4 characters of the value, to tell tokens apart. */
  hint: string
}

export interface CreateMcpTokenRequest {
  name: string
  /** 1 to MCP_TOKEN_MAX_DAYS. */
  expiresInDays: number
  connectionIds: string[] | null
  readOnly: boolean
}

export interface CreateMcpTokenResponse {
  token: McpTokenInfo
  /** The value, shown once: `mgv_pat_…`. */
  value: string
}

/** An OAuth client the user allowed (one grant per user and client). */
export interface McpGrantInfo {
  id: string
  sub: string
  clientId: string
  clientName: string
  createdAt: string
  lastUsedAt: string | null
}

export interface McpIdRequest {
  id: string
}

/** Administration › MCP: every token and grant of every user. */
export interface McpCredentialsOverview {
  tokens: McpTokenInfo[]
  grants: McpGrantInfo[]
}

export interface McpAdminRevokeRequest {
  kind: 'token' | 'grant'
  id: string
}

export interface SetMcpEnabledRequest {
  enabled: boolean
}

export interface SetMcpConnectionSettingsRequest {
  connectionId: string
  settings: McpConnectionSettings
  /**
   * The connection name typed by the admin: required to set a production connection to
   * read and write.
   */
  confirmName?: string
}

// ---------------------------------------------------------------------------------------
// Write confirmation

/** How long the user has to answer a confirmation. */
export const MCP_CONFIRM_TIMEOUT_MS = 60_000
/** "Trust for 10 minutes". */
export const MCP_TRUST_MS = 10 * 60_000
/**
 * "Trust for 10 minutes" only covers writes that touch at most this many documents; larger
 * ones (and every `deleteMany`) are always asked.
 */
export const MCP_TRUST_MAX_AFFECTED = 100

/** Something the user must know before allowing a write, shown as a warning. */
export type McpConfirmWarning =
  /** A TTL index (`expireAfterSeconds`): the server will delete documents by itself. */
  { kind: 'ttlIndex'; expireAfterSeconds: number }

/** A write waiting for the user's answer (sent to the user's most recently active tab). */
export interface McpConfirmRequest {
  id: string
  /** MCP client name (and version) as reported, e.g. "Claude Code 2.1". */
  client: string
  tool: string
  connectionId: string
  connectionName: string
  environment: 'production' | 'test' | 'development' | 'none'
  /** Connection colour (palette value) or null. */
  color: string | null
  database: string
  collection: string
  /** The exact operation in shell syntax. */
  operation: string
  /**
   * Documents it would touch, counted just before asking; null when not countable. For a TTL
   * index: documents that would expire as soon as it is built.
   */
  affected: number | null
  /** A warning to show above the operation (destructive side effects), or null. */
  warning: McpConfirmWarning | null
  /** A few matching documents in shell syntax (shown on request). */
  samples: string[]
  /** Reason given by the client, if any. */
  reason: string | null
  /**
   * "Trust for 10 minutes" is offered: never on production, for TTL indexes, for
   * `deleteMany`, or for writes touching more than `MCP_TRUST_MAX_AFFECTED` documents.
   */
  canTrust: boolean
  /** ISO-8601 deadline: denied when reached. */
  expiresAt: string
}

export type McpConfirmDecision = 'allow' | 'deny'

export interface McpConfirmAnswer {
  id: string
  decision: McpConfirmDecision
  /**
   * With `allow`: trust the same tool on the same connection, database and collection for
   * 10 minutes (same client session or credential).
   */
  trust: boolean
}

/** The request is no longer pending (answered elsewhere, timed out, cancelled). */
export interface McpConfirmClosed {
  id: string
}

// ---------------------------------------------------------------------------------------
// Activity

export type McpTokenKind = 'oauth' | 'pat' | 'desktop'

export type McpCallOutcome = 'ok' | 'error' | 'denied' | 'timeout'

/** One MCP tool call, as recorded in the activity log. */
export interface McpActivityEntry {
  /** ISO-8601. */
  at: string
  sub: string | null
  /** Client name as the client reported it (self-reported: not proof of identity). */
  client: string
  /** Always true: `client` is what the client says it is (older entries: absent). */
  clientSelfReported?: boolean
  tokenKind: McpTokenKind
  /** The token or grant used (server mode); null on the desktop. */
  credentialId?: string | null
  /** The OAuth client id (server mode, OAuth); null otherwise. */
  clientId?: string | null
  tool: string
  connectionId: string | null
  database: string | null
  collection: string | null
  /** Arguments as compact JSON, cut at 500 characters. */
  args: string
  /** SHA-256 (hex) of the full arguments as compact JSON, and their length in characters. */
  argsHash?: string
  argsLength?: number
  /** SHA-256 (hex) and length of the operation text the user confirmed (write tools). */
  operationHash?: string
  operationLength?: number
  durationMs: number
  /** Size of the result sent to the client, in bytes. */
  resultBytes: number
  outcome: McpCallOutcome
  /** English error message for `error` / `denied` / `timeout`. */
  error?: string
}

export interface McpActivityQuery {
  sub?: string
  tool?: string
  outcome?: McpCallOutcome
  /** Most entries to return, newest first (default 200, max 1000). */
  limit?: number
}

/** Errors of the MCP channels (i18n keys in `errors.json`, namespace `errors`). */
export const MCP_ERROR_CODES = {
  /** The token, grant or confirmation does not exist (or belongs to someone else). */
  notFound: 'errors:mcp.notFound',
  /** A production connection needs its name typed to allow writes. */
  confirmName: 'errors:mcp.confirmName',
  /** The confirmation was already answered or timed out. */
  confirmationClosed: 'errors:mcp.confirmationClosed'
} as const

// ---------------------------------------------------------------------------------------
// Desktop app: Settings › MCP server

/** Default port of the desktop MCP server (Streamable HTTP on 127.0.0.1). */
export const MCP_DEFAULT_PORT = 27097
export const MCP_MIN_PORT = 1024
export const MCP_MAX_PORT = 65535

/** Prefix of the desktop bearer token. */
export const MCP_DESKTOP_TOKEN_PREFIX = 'mgv_'

/** The limits the user can change in Settings › MCP server. */
export interface McpDesktopLimits {
  /** Most documents a find / aggregate returns. */
  maxDocuments: number
  /** Largest result, in bytes; longer results are cut and say so. */
  maxResponseBytes: number
  /** `maxTimeMS` of every read. */
  maxTimeMS: number
}

export const MCP_DEFAULT_DESKTOP_LIMITS: McpDesktopLimits = {
  maxDocuments: 500,
  maxResponseBytes: 256 * 1024,
  maxTimeMS: 30_000
}

/** Choices offered by the settings page (any value within the bounds is accepted). */
export const MCP_MAX_DOCUMENTS_CHOICES = [50, 100, 200, 500, 1000] as const
export const MCP_MAX_RESPONSE_CHOICES = [
  64 * 1024,
  128 * 1024,
  256 * 1024,
  512 * 1024,
  1024 * 1024,
  4 * 1024 * 1024
] as const
export const MCP_TIME_LIMIT_CHOICES = [5_000, 10_000, 30_000, 60_000, 120_000] as const

export const MCP_LIMIT_BOUNDS = {
  maxDocuments: { min: 1, max: 1000 },
  maxResponseBytes: { min: 16 * 1024, max: 16 * 1024 * 1024 },
  maxTimeMS: { min: 1_000, max: 600_000 }
} as const

/** An MCP client the user allowed (identified by the name it reports in `initialize`). */
export interface McpDesktopClient {
  name: string
  /** Version reported at the last connection. */
  version: string | null
  /** ISO-8601. */
  approvedAt: string
  lastSeenAt: string | null
}

/** How a client reaches the desktop server. */
export type McpDesktopTransport = 'http' | 'stdio'

/** What Settings › MCP server and the status bar show. */
export interface McpDesktopStatus {
  enabled: boolean
  /** Every call is refused while paused (the server keeps running). */
  paused: boolean
  port: number
  /** `running` when listening; `error` when it could not start (see `error`). */
  state: 'off' | 'running' | 'error'
  error: 'portInUse' | 'failed' | null
  /** `http://127.0.0.1:<port>/mcp`. */
  endpointUrl: string
  /** The last 4 characters of the token, to recognise it. */
  tokenHint: string
  /** False when the OS offers no secure storage: the token lasts until Mongrove quits. */
  tokenPersistent: boolean
  limits: McpDesktopLimits
  /** Allowed clients, most recently seen first. */
  clients: McpDesktopClient[]
  /** Names of the clients connected now. */
  connected: string[]
  /**
   * The command MCP clients run for stdio: Mongrove's executable in Node mode (`env`) with
   * the launcher script, the local socket and the arguments that start Mongrove.
   */
  stdio: { command: string; args: string[]; env: Record<string, string> }
}

/** `mcp:desktopUpdate`: fields left out are kept. */
export interface McpDesktopUpdate {
  enabled?: boolean
  paused?: boolean
  port?: number
  limits?: Partial<McpDesktopLimits>
}

/** A new MCP client asks to connect (desktop): the user allows or denies it. */
export interface McpClientApprovalRequest {
  id: string
  client: string
  version: string | null
  transport: McpDesktopTransport
  /** ISO-8601 deadline: denied when reached. */
  expiresAt: string
}

export interface McpClientApprovalAnswer {
  id: string
  allow: boolean
}

export interface McpClientNameRequest {
  name: string
}

/** Requests shown to the user now (a window that just opened asks for them). */
export interface McpPendingPrompts {
  confirmations: McpConfirmRequest[]
  approvals: McpClientApprovalRequest[]
}
