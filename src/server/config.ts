/**
 * Server configuration, read from the environment once at start (features/server-mode.md,
 * "Configuration"). Every problem is collected and reported together; the server refuses to
 * start on any of them. Error messages never contain the secret key.
 */

import { readFileSync } from 'node:fs'
import { SERVER_HTTP } from '@shared/server-protocol'
import {
  GROUP_ID_PATTERN,
  LOCAL_USERNAME_PATTERN,
  MAX_PROVIDER_NAME_LENGTH,
  MAX_SIGN_IN_GROUP_VALUES,
  normalizeSignInGroups
} from '@shared/types/auth'
import {
  DEFAULT_OIDC_GROUPS,
  OIDC_GROUPS_CASES,
  OIDC_GROUPS_SOURCES,
  captureGroupCount,
  type OidcGroupsCase,
  type OidcGroupsSettings,
  type OidcGroupsSource
} from './auth/oidc-groups'
import { parseTrustedProxies, type TrustedProxies } from './http/request'

export const AUTH_PROVIDERS = ['mock', 'oidc', 'local'] as const
export type AuthProviderName = (typeof AUTH_PROVIDERS)[number]

export interface MockUser {
  sub: string
  name: string
  email?: string
  /**
   * The simulated groups claim: any strings (group ids, GUIDs, LDAP DNs…), resolved to
   * groups like a real provider's values.
   */
  groups?: string[]
}

/** Path of the OpenID Connect redirect URI (`<MONGROVE_PUBLIC_URL>/auth/callback`). */
export const OIDC_CALLBACK_PATH = SERVER_HTTP.callback
/** Where the provider sends the browser back after signing out (`/auth/signed-out`). */
export const OIDC_SIGNED_OUT_PATH = SERVER_HTTP.signedOut

export const OIDC_TOKEN_AUTH_METHODS = [
  'auto',
  'client_secret_basic',
  'client_secret_post',
  'none'
] as const
export type OidcTokenAuthMethod = (typeof OIDC_TOKEN_AUTH_METHODS)[number]

/** `MONGROVE_AUTH=oidc` settings (features/server-mode.md, "OpenID Connect provider"). */
export interface OidcConfig {
  /** `MONGROVE_OIDC_ISSUER`, as configured (discovery appends `/.well-known/…`). */
  issuer: string
  clientId: string
  /**
   * From `MONGROVE_OIDC_CLIENT_SECRET` or the file of `MONGROVE_OIDC_CLIENT_SECRET_FILE`;
   * undefined for a public client. Never log it.
   */
  clientSecret?: string
  tokenAuthMethod: OidcTokenAuthMethod
  /** Always contains `openid`. */
  scopes: string[]
  /** `<public URL>/auth/callback`. */
  redirectUri: string
  /** `<public URL>/auth/signed-out`. */
  postLogoutRedirectUri: string
  /** `provider`: RP-initiated logout when the provider supports it; `local`: Mongrove only. */
  logout: 'provider' | 'local'
  /** Accepted clock difference for the ID token's `exp` / `iat` / `nbf`, in seconds. */
  clockToleranceSeconds: number
  /** Plain-HTTP issuer allowed (loopback, or `MONGROVE_OIDC_ALLOW_HTTP=true`). */
  allowHttp: boolean
  groups: OidcGroupsSettings
}

/** `MONGROVE_AUTH=local` settings (features/local-auth.md). */
export interface LocalAuthConfig {
  /** `MONGROVE_LOCAL_ADMIN`, lowercased: the first administrator's username. */
  admin: string
  /** `MONGROVE_LOCAL_ADMIN_RESET`: reset the first administrator at start. */
  reset: boolean
}

/**
 * The shared state database (features/server-replicas.md): `MONGROVE_STATE_MONGODB_URI`
 * (or `_FILE`), `MONGROVE_STATE_DATABASE`, `MONGROVE_STATE_POLL_MS`.
 */
export interface StateConfig {
  /** The connection string. Contains credentials: never log it. */
  uri: string
  database: string
  /** Polling interval of the change feed without a replica set, in ms. */
  pollMs: number
}

export interface ServerConfig {
  port: number
  /** `MONGROVE_PUBLIC_URL` without a trailing slash. */
  publicUrl: string
  /** Origin of `publicUrl` (scheme://host[:port]), used for Origin checks. */
  publicOrigin: string
  /**
   * Origins accepted by the Origin checks and the CSP: `publicOrigin` first, then the
   * aliases of `MONGROVE_EXTRA_ORIGINS`.
   */
  allowedOrigins: ReadonlySet<string>
  dataDir: string
  /** AES-256 key (32 bytes). Never log it. */
  secretKey: Buffer
  auth: AuthProviderName
  /** Present when `auth` is `oidc`. */
  oidc?: OidcConfig
  /** Present when `auth` is `local`. */
  local?: LocalAuthConfig
  mockUsers: MockUser[]
  admins: ReadonlySet<string>
  /** Group ids whose members (local or from sign-in) are global admins. */
  adminGroups: ReadonlySet<string>
  cookieSecure: boolean
  trustProxy: boolean
  /**
   * `MONGROVE_TRUSTED_PROXIES` (with `trustProxy`): which `X-Forwarded-For` hops are trusted
   * proxies when reading the client's address. Absent = one hop.
   */
  trustedProxies?: TrustedProxies
  /** `MONGROVE_MCP`: initial state of the MCP switch (the admin's choice is persisted). */
  mcp: boolean
  /** Folder of the web build of the renderer (index.html and assets). */
  staticDir: string
  /**
   * `MONGROVE_MAX_IMPORT_BYTES`: largest uploaded import file (features/import-export.md);
   * absent = `DEFAULT_MAX_IMPORT_BYTES`.
   */
  maxImportBytes?: number
  /**
   * `MONGROVE_MAX_TIME_MS`: the longest `maxTimeMS` of the reads users run (query,
   * aggregation, chart, schema analysis, bulk preview); "no limit" and longer values become
   * this ceiling. 0 = no ceiling. Absent = `DEFAULT_MAX_TIME_MS`.
   */
  maxTimeMSCeiling?: number
  /** Present with a shared state database (several replicas); absent = the data folder. */
  state?: StateConfig
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError'

  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  }
}

export const DEFAULT_PORT = 8080
/** Default largest uploaded import file: 1 GiB. */
export const DEFAULT_MAX_IMPORT_BYTES = 1024 * 1024 * 1024
/** Default ceiling of `maxTimeMS` in server mode: 2 minutes. */
export const DEFAULT_MAX_TIME_MS = 120_000
export const DEFAULT_DATA_DIR = '/data'
export const MAX_SUB_LENGTH = 256
export const MAX_NAME_LENGTH = 256
export const MAX_EMAIL_LENGTH = 320
export const DEFAULT_OIDC_SCOPES = ['openid', 'profile', 'email']
export const DEFAULT_OIDC_CLOCK_TOLERANCE = 30
export const MAX_OIDC_CLOCK_TOLERANCE = 600

type Env = Readonly<Record<string, string | undefined>>

function parseBoolean(env: Env, name: string, fallback: boolean, problems: string[]): boolean {
  const raw = env[name]?.trim().toLowerCase()
  if (raw === undefined || raw === '') return fallback
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  problems.push(`${name} must be "true" or "false"`)
  return fallback
}

function parsePort(env: Env, problems: string[]): number {
  const raw = env['MONGROVE_PORT']?.trim()
  if (raw === undefined || raw === '') return DEFAULT_PORT
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 0 || port > 65535) {
    problems.push('MONGROVE_PORT must be an integer between 0 and 65535')
    return DEFAULT_PORT
  }
  return port
}

function parseSecretKey(env: Env, problems: string[]): Buffer {
  const raw = env['MONGROVE_SECRET_KEY']?.trim()
  if (!raw) {
    problems.push(
      'MONGROVE_SECRET_KEY is required: 32 random bytes, base64 (e.g. `openssl rand -base64 32`)'
    )
    return Buffer.alloc(0)
  }
  const key = /^[A-Za-z0-9+/_-]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (key.length !== 32) {
    problems.push('MONGROVE_SECRET_KEY must be exactly 32 bytes, base64-encoded')
    return Buffer.alloc(0)
  }
  return key
}

function isString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max
}

export function parseMockUsers(raw: string | undefined, problems: string[]): MockUser[] {
  if (raw === undefined || raw.trim() === '') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    problems.push(
      'MONGROVE_MOCK_USERS must be a JSON array of { "sub", "name", "email", "groups" }'
    )
    return []
  }
  if (!Array.isArray(parsed)) {
    problems.push(
      'MONGROVE_MOCK_USERS must be a JSON array of { "sub", "name", "email", "groups" }'
    )
    return []
  }
  const users: MockUser[] = []
  parsed.forEach((entry: unknown, index) => {
    const o = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const { sub, name, email, groups } = o
    if (!isString(sub, MAX_SUB_LENGTH)) {
      problems.push(`MONGROVE_MOCK_USERS[${index}].sub must be a non-empty string`)
      return
    }
    if (name !== undefined && !isString(name, MAX_NAME_LENGTH)) {
      problems.push(`MONGROVE_MOCK_USERS[${index}].name must be a non-empty string`)
      return
    }
    if (email !== undefined && !isString(email, MAX_EMAIL_LENGTH)) {
      problems.push(`MONGROVE_MOCK_USERS[${index}].email must be a non-empty string`)
      return
    }
    if (
      groups !== undefined &&
      (!Array.isArray(groups) ||
        groups.length > MAX_SIGN_IN_GROUP_VALUES ||
        !(groups as unknown[]).every((g) => isString(g, MAX_PROVIDER_NAME_LENGTH)))
    ) {
      problems.push(
        `MONGROVE_MOCK_USERS[${index}].groups must be an array of at most ` +
          `${MAX_SIGN_IN_GROUP_VALUES} non-empty strings of at most ` +
          `${MAX_PROVIDER_NAME_LENGTH} characters`
      )
      return
    }
    if (users.some((u) => u.sub === sub)) {
      problems.push(`MONGROVE_MOCK_USERS has a duplicate sub "${sub}"`)
      return
    }
    const user: MockUser = { sub, name: name ?? sub }
    if (email !== undefined) user.email = email
    const claim = normalizeSignInGroups(Array.isArray(groups) ? (groups as unknown[]) : [])
    if (claim.length > 0) user.groups = claim
    users.push(user)
  })
  return users
}

function parsePublicUrl(env: Env, port: number, problems: string[]): URL {
  const raw = env['MONGROVE_PUBLIC_URL']?.trim() || `http://localhost:${port}`
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('scheme')
    if (url.username || url.password || url.search || url.hash) throw new Error('extra parts')
    if (url.pathname !== '/' && url.pathname !== '') {
      problems.push('MONGROVE_PUBLIC_URL must not have a path: serve Mongrove at the root')
    }
    return url
  } catch {
    problems.push(
      'MONGROVE_PUBLIC_URL must be an http:// or https:// URL, e.g. https://mongrove.example.com'
    )
    return new URL(`http://localhost:${port}`)
  }
}

/**
 * `MONGROVE_EXTRA_ORIGINS`: comma-separated http(s) URLs (no path) where the same server is
 * also reached, e.g. a second host name on the ingress.
 */
function parseExtraOrigins(env: Env, problems: string[]): string[] {
  const origins: string[] = []
  for (const raw of (env['MONGROVE_EXTRA_ORIGINS'] ?? '').split(',').map((o) => o.trim())) {
    if (raw === '') continue
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('scheme')
      if (url.username || url.password || url.search || url.hash) throw new Error('extra parts')
      if (url.pathname !== '/' && url.pathname !== '') throw new Error('path')
      origins.push(url.origin)
    } catch {
      problems.push(
        `MONGROVE_EXTRA_ORIGINS: "${raw}" must be an http:// or https:// URL without a path`
      )
    }
  }
  return origins
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function oneOf<T extends string>(
  env: Env,
  name: string,
  allowed: readonly T[],
  fallback: T,
  problems: string[]
): T {
  const raw = env[name]?.trim()
  if (raw === undefined || raw === '') return fallback
  if ((allowed as readonly string[]).includes(raw)) return raw as T
  problems.push(`${name} must be one of: ${allowed.join(', ')}`)
  return fallback
}

/** The groups-claim settings (`MONGROVE_OIDC_GROUPS_*`). */
function parseOidcGroups(env: Env, problems: string[]): OidcGroupsSettings {
  const claim = env['MONGROVE_OIDC_GROUPS_CLAIM']?.trim() || DEFAULT_OIDC_GROUPS.claim
  const source = oneOf<OidcGroupsSource>(
    env,
    'MONGROVE_OIDC_GROUPS_SOURCE',
    OIDC_GROUPS_SOURCES,
    DEFAULT_OIDC_GROUPS.source,
    problems
  )
  // The separator is used as it is (not trimmed): a single space is a valid separator.
  const separatorRaw = env['MONGROVE_OIDC_GROUPS_SEPARATOR']
  const separator =
    separatorRaw === undefined || separatorRaw === '' ? DEFAULT_OIDC_GROUPS.separator : separatorRaw
  const field = env['MONGROVE_OIDC_GROUPS_FIELD']?.trim() || DEFAULT_OIDC_GROUPS.field
  const groupsCase = oneOf<OidcGroupsCase>(
    env,
    'MONGROVE_OIDC_GROUPS_CASE',
    OIDC_GROUPS_CASES,
    DEFAULT_OIDC_GROUPS.case,
    problems
  )
  const settings: OidcGroupsSettings = { claim, source, separator, field, case: groupsCase }
  const patternRaw = env['MONGROVE_OIDC_GROUPS_PATTERN']?.trim()
  if (patternRaw) {
    try {
      const pattern = new RegExp(patternRaw)
      if (captureGroupCount(patternRaw) !== 1) {
        problems.push(
          'MONGROVE_OIDC_GROUPS_PATTERN must have exactly one capture group, e.g. ^CN=([^,]+)'
        )
      } else {
        settings.pattern = pattern
      }
    } catch {
      problems.push('MONGROVE_OIDC_GROUPS_PATTERN is not a valid regular expression')
    }
  }
  return settings
}

function parseOidc(
  env: Env,
  publicUrl: URL,
  problems: string[],
  readFile: (path: string) => string
): OidcConfig {
  const allowHttpFlag = parseBoolean(env, 'MONGROVE_OIDC_ALLOW_HTTP', false, problems)
  const issuerRaw = env['MONGROVE_OIDC_ISSUER']?.trim()
  let issuer = ''
  let allowHttp = false
  if (!issuerRaw) {
    problems.push(
      'MONGROVE_OIDC_ISSUER is required with MONGROVE_AUTH=oidc, e.g. https://login.example.com/realms/main'
    )
  } else {
    try {
      const url = new URL(issuerRaw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('scheme')
      if (url.username || url.password || url.search || url.hash) throw new Error('extra parts')
      if (url.protocol === 'http:') {
        allowHttp = LOOPBACK_HOSTS.has(url.hostname) || allowHttpFlag
        if (!allowHttp) {
          problems.push(
            'MONGROVE_OIDC_ISSUER must be https:// (plain http only on localhost, or with ' +
              'MONGROVE_OIDC_ALLOW_HTTP=true on a trusted network)'
          )
        }
      }
      issuer = issuerRaw
    } catch {
      problems.push('MONGROVE_OIDC_ISSUER must be an https:// URL without query or fragment')
    }
  }

  const clientId = env['MONGROVE_OIDC_CLIENT_ID']?.trim() ?? ''
  if (clientId === '') problems.push('MONGROVE_OIDC_CLIENT_ID is required with MONGROVE_AUTH=oidc')

  // The secret comes from the environment or from a file (a mounted Kubernetes Secret).
  // Error messages never contain it.
  const secretRaw = env['MONGROVE_OIDC_CLIENT_SECRET']?.trim()
  const secretFile = env['MONGROVE_OIDC_CLIENT_SECRET_FILE']?.trim()
  let clientSecret: string | undefined
  if (secretRaw && secretFile) {
    problems.push(
      'Set either MONGROVE_OIDC_CLIENT_SECRET or MONGROVE_OIDC_CLIENT_SECRET_FILE, not both'
    )
  } else if (secretRaw) {
    clientSecret = secretRaw
  } else if (secretFile) {
    try {
      clientSecret = readFile(secretFile).trim()
      if (clientSecret === '') {
        problems.push(`MONGROVE_OIDC_CLIENT_SECRET_FILE: the file ${secretFile} is empty`)
        clientSecret = undefined
      }
    } catch {
      problems.push(`MONGROVE_OIDC_CLIENT_SECRET_FILE: cannot read the file ${secretFile}`)
    }
  }

  const tokenAuthMethod = oneOf<OidcTokenAuthMethod>(
    env,
    'MONGROVE_OIDC_TOKEN_AUTH_METHOD',
    OIDC_TOKEN_AUTH_METHODS,
    'auto',
    problems
  )
  if (
    (tokenAuthMethod === 'client_secret_basic' || tokenAuthMethod === 'client_secret_post') &&
    secretRaw === undefined &&
    secretFile === undefined
  ) {
    problems.push(`MONGROVE_OIDC_TOKEN_AUTH_METHOD=${tokenAuthMethod} needs a client secret`)
  }

  const scopesRaw = env['MONGROVE_OIDC_SCOPES']?.trim()
  const scopes = scopesRaw
    ? [...new Set(scopesRaw.split(/[\s,]+/).filter((scope) => scope !== ''))]
    : [...DEFAULT_OIDC_SCOPES]
  if (!scopes.includes('openid')) {
    problems.push('MONGROVE_OIDC_SCOPES must include "openid"')
  }

  const logout = oneOf(
    env,
    'MONGROVE_OIDC_LOGOUT',
    ['provider', 'local'] as const,
    'provider',
    problems
  )

  let clockToleranceSeconds = DEFAULT_OIDC_CLOCK_TOLERANCE
  const toleranceRaw = env['MONGROVE_OIDC_CLOCK_TOLERANCE']?.trim()
  if (toleranceRaw) {
    const value = Number(toleranceRaw)
    if (!/^\d+$/.test(toleranceRaw) || value > MAX_OIDC_CLOCK_TOLERANCE) {
      problems.push(
        `MONGROVE_OIDC_CLOCK_TOLERANCE must be a number of seconds between 0 and ${MAX_OIDC_CLOCK_TOLERANCE}`
      )
    } else {
      clockToleranceSeconds = value
    }
  }

  const config: OidcConfig = {
    issuer,
    clientId,
    tokenAuthMethod,
    scopes,
    redirectUri: `${publicUrl.origin}${OIDC_CALLBACK_PATH}`,
    postLogoutRedirectUri: `${publicUrl.origin}${OIDC_SIGNED_OUT_PATH}`,
    logout,
    clockToleranceSeconds,
    allowHttp,
    groups: parseOidcGroups(env, problems)
  }
  if (clientSecret !== undefined) config.clientSecret = clientSecret
  return config
}

/** `MONGROVE_LOCAL_ADMIN` and `MONGROVE_LOCAL_ADMIN_RESET`. */
function parseLocal(env: Env, problems: string[]): LocalAuthConfig {
  const reset = parseBoolean(env, 'MONGROVE_LOCAL_ADMIN_RESET', false, problems)
  const raw = env['MONGROVE_LOCAL_ADMIN']?.trim().toLowerCase() ?? ''
  if (raw === '') {
    problems.push(
      'MONGROVE_LOCAL_ADMIN is required with MONGROVE_AUTH=local: the username of the first administrator, e.g. admin'
    )
  } else if (!LOCAL_USERNAME_PATTERN.test(raw)) {
    problems.push(
      'MONGROVE_LOCAL_ADMIN must be a username of 1 to 64 lowercase letters, digits, ".", "_" and "-"'
    )
  }
  return { admin: raw, reset }
}

export const DEFAULT_STATE_DATABASE = 'mongrove_state'
export const DEFAULT_STATE_POLL_MS = 2000
const STATE_DATABASE_PATTERN = /^[A-Za-z0-9_-]{1,63}$/

/** The shared state database settings, or undefined without `MONGROVE_STATE_MONGODB_URI`. */
export function parseState(
  env: Env,
  problems: string[],
  readFile: (path: string) => string
): StateConfig | undefined {
  // The URI contains credentials: error messages never contain it.
  const raw = env['MONGROVE_STATE_MONGODB_URI']?.trim()
  const file = env['MONGROVE_STATE_MONGODB_URI_FILE']?.trim()
  let uri: string | undefined
  if (raw && file) {
    problems.push(
      'Set either MONGROVE_STATE_MONGODB_URI or MONGROVE_STATE_MONGODB_URI_FILE, not both'
    )
    return undefined
  }
  if (raw) uri = raw
  else if (file) {
    try {
      uri = readFile(file).trim()
    } catch {
      problems.push(`MONGROVE_STATE_MONGODB_URI_FILE: cannot read the file ${file}`)
      return undefined
    }
    if (uri === '') {
      problems.push(`MONGROVE_STATE_MONGODB_URI_FILE: the file ${file} is empty`)
      return undefined
    }
  }
  if (uri === undefined) return undefined
  if (!/^mongodb(\+srv)?:\/\/\S+$/.test(uri)) {
    problems.push(
      'MONGROVE_STATE_MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string'
    )
  }
  const database = env['MONGROVE_STATE_DATABASE']?.trim() || DEFAULT_STATE_DATABASE
  if (!STATE_DATABASE_PATTERN.test(database)) {
    problems.push(
      'MONGROVE_STATE_DATABASE must be 1 to 63 letters, digits, "_" or "-" (default mongrove_state)'
    )
  }
  const pollRaw = env['MONGROVE_STATE_POLL_MS']?.trim()
  let pollMs = DEFAULT_STATE_POLL_MS
  if (pollRaw) {
    const value = Number(pollRaw)
    if (!Number.isSafeInteger(value) || value < 100 || value > 60_000) {
      problems.push('MONGROVE_STATE_POLL_MS must be an integer from 100 to 60000 (milliseconds)')
    } else {
      pollMs = value
    }
  }
  return { uri, database, pollMs }
}

export interface ConfigDefaults {
  staticDir: string
  /** Reads `MONGROVE_OIDC_CLIENT_SECRET_FILE` and `MONGROVE_STATE_MONGODB_URI_FILE` (tests). */
  readFile?: (path: string) => string
}

/** Reads and validates the configuration. Throws a `ConfigError` listing every problem. */
export function loadConfig(env: Env, defaults: ConfigDefaults): ServerConfig {
  const problems: string[] = []
  const port = parsePort(env, problems)
  const publicUrl = parsePublicUrl(env, port, problems)
  const secretKey = parseSecretKey(env, problems)
  const extraOrigins = parseExtraOrigins(env, problems)

  const authRaw = env['MONGROVE_AUTH']?.trim()
  let auth: AuthProviderName = 'mock'
  if (!authRaw) {
    problems.push(`MONGROVE_AUTH is required; supported: ${AUTH_PROVIDERS.join(', ')}`)
  } else if (!(AUTH_PROVIDERS as readonly string[]).includes(authRaw)) {
    problems.push(
      `MONGROVE_AUTH "${authRaw}" is not supported; supported: ${AUTH_PROVIDERS.join(', ')}`
    )
  } else {
    auth = authRaw as AuthProviderName
  }
  // The simulated sign-in lets anyone sign in as anyone: refused on any address other than
  // loopback unless explicitly allowed (a demo on a trusted network).
  const allowMock = parseBoolean(env, 'MONGROVE_ALLOW_MOCK', false, problems)
  if (authRaw === 'mock' && !allowMock) {
    const reachable = [publicUrl.origin, ...extraOrigins].filter(
      (origin) => !LOOPBACK_HOSTS.has(new URL(origin).hostname)
    )
    if (reachable.length > 0) {
      problems.push(
        `MONGROVE_AUTH=mock lets anyone sign in as any user, and ${reachable.join(', ')} is not ` +
          'a loopback address: use MONGROVE_AUTH=local or oidc, or set MONGROVE_ALLOW_MOCK=true ' +
          'for a demo on a trusted network'
      )
    }
  }

  const readFile = defaults.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  const oidc = auth === 'oidc' ? parseOidc(env, publicUrl, problems, readFile) : undefined
  const state = parseState(env, problems, readFile)
  const local = auth === 'local' ? parseLocal(env, problems) : undefined
  // Local accounts ignore MONGROVE_MOCK_USERS (and MONGROVE_OIDC_*).
  const mockUsers = auth === 'local' ? [] : parseMockUsers(env['MONGROVE_MOCK_USERS'], problems)
  const admins = new Set(
    (env['MONGROVE_ADMINS'] ?? '')
      .split(',')
      .map((sub) => sub.trim())
      .filter((sub) => sub !== '')
  )
  // The first local administrator is always a global admin.
  if (local && local.admin !== '') admins.add(local.admin)
  const adminGroups = new Set<string>()
  for (const id of (env['MONGROVE_ADMIN_GROUPS'] ?? '').split(',').map((g) => g.trim())) {
    if (id === '') continue
    if (GROUP_ID_PATTERN.test(id)) adminGroups.add(id)
    else {
      problems.push(
        `MONGROVE_ADMIN_GROUPS: "${id}" is not a group id ` +
          '(lowercase letters, digits, "-", "_" and ".", at most 64 characters)'
      )
    }
  }
  const cookieSecure = parseBoolean(
    env,
    'MONGROVE_COOKIE_SECURE',
    publicUrl.protocol === 'https:',
    problems
  )
  const trustProxy = parseBoolean(env, 'MONGROVE_TRUST_PROXY', false, problems)
  const trustedProxiesRaw = env['MONGROVE_TRUSTED_PROXIES']?.trim()
  let trustedProxies: TrustedProxies | undefined
  if (trustedProxiesRaw) {
    const parsed = parseTrustedProxies(trustedProxiesRaw)
    if (typeof parsed === 'string') problems.push(`MONGROVE_TRUSTED_PROXIES: ${parsed}`)
    else if (!trustProxy) {
      problems.push('MONGROVE_TRUSTED_PROXIES needs MONGROVE_TRUST_PROXY=true')
    } else trustedProxies = parsed
  }
  const mcpRaw = env['MONGROVE_MCP']?.trim().toLowerCase()
  let mcp = false
  if (mcpRaw === 'on' || mcpRaw === 'true' || mcpRaw === '1') mcp = true
  else if (mcpRaw !== undefined && mcpRaw !== '' && !['off', 'false', '0'].includes(mcpRaw)) {
    problems.push('MONGROVE_MCP must be "on" or "off"')
  }
  const dataDir = env['MONGROVE_DATA_DIR']?.trim() || DEFAULT_DATA_DIR
  const staticDir = env['MONGROVE_STATIC_DIR']?.trim() || defaults.staticDir
  const maxImportRaw = env['MONGROVE_MAX_IMPORT_BYTES']?.trim()
  let maxImportBytes = DEFAULT_MAX_IMPORT_BYTES
  if (maxImportRaw) {
    const value = Number(maxImportRaw)
    if (!Number.isSafeInteger(value) || value < 1024) {
      problems.push('MONGROVE_MAX_IMPORT_BYTES must be an integer of at least 1024 (bytes)')
    } else {
      maxImportBytes = value
    }
  }

  const maxTimeRaw = env['MONGROVE_MAX_TIME_MS']?.trim()
  let maxTimeMSCeiling = DEFAULT_MAX_TIME_MS
  if (maxTimeRaw) {
    const value = Number(maxTimeRaw)
    if (!Number.isSafeInteger(value) || value < 0 || (value > 0 && value < 1000)) {
      problems.push(
        'MONGROVE_MAX_TIME_MS must be 0 (no ceiling) or an integer of at least 1000 (ms)'
      )
    } else {
      maxTimeMSCeiling = value
    }
  }

  if (problems.length > 0) throw new ConfigError(problems)
  return {
    port,
    publicUrl: publicUrl.origin,
    publicOrigin: publicUrl.origin,
    allowedOrigins: new Set([publicUrl.origin, ...extraOrigins]),
    dataDir,
    secretKey,
    auth,
    ...(oidc ? { oidc } : {}),
    ...(local ? { local } : {}),
    mockUsers,
    admins,
    adminGroups,
    cookieSecure,
    trustProxy,
    ...(trustedProxies ? { trustedProxies } : {}),
    mcp,
    staticDir,
    maxImportBytes,
    maxTimeMSCeiling,
    ...(state ? { state } : {})
  }
}
