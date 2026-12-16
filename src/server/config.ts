/**
 * Server configuration, read from the environment once at start (features/server-mode.md,
 * "Configuration"). Every problem is collected and reported together; the server refuses to
 * start on any of them. Error messages never contain the secret key.
 */

import {
  GROUP_ID_PATTERN,
  MAX_PROVIDER_NAME_LENGTH,
  MAX_SIGN_IN_GROUP_VALUES,
  normalizeSignInGroups
} from '@shared/types/auth'

export const AUTH_PROVIDERS = ['mock'] as const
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
  mockUsers: MockUser[]
  admins: ReadonlySet<string>
  /** Group ids whose members (local or from sign-in) are global admins. */
  adminGroups: ReadonlySet<string>
  cookieSecure: boolean
  trustProxy: boolean
  /** `MONGROVE_MCP`: initial state of the MCP switch (the admin's choice is persisted). */
  mcp: boolean
  /** Folder of the web build of the renderer (index.html and assets). */
  staticDir: string
  /**
   * `MONGROVE_MAX_IMPORT_BYTES`: largest uploaded import file (features/import-export.md);
   * absent = `DEFAULT_MAX_IMPORT_BYTES`.
   */
  maxImportBytes?: number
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
export const DEFAULT_DATA_DIR = '/data'
export const MAX_SUB_LENGTH = 256
export const MAX_NAME_LENGTH = 256
export const MAX_EMAIL_LENGTH = 320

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

/** Reads and validates the configuration. Throws a `ConfigError` listing every problem. */
export function loadConfig(env: Env, defaults: { staticDir: string }): ServerConfig {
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

  const mockUsers = parseMockUsers(env['MONGROVE_MOCK_USERS'], problems)
  const admins = new Set(
    (env['MONGROVE_ADMINS'] ?? '')
      .split(',')
      .map((sub) => sub.trim())
      .filter((sub) => sub !== '')
  )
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

  if (problems.length > 0) throw new ConfigError(problems)
  return {
    port,
    publicUrl: publicUrl.origin,
    publicOrigin: publicUrl.origin,
    allowedOrigins: new Set([publicUrl.origin, ...extraOrigins]),
    dataDir,
    secretKey,
    auth,
    mockUsers,
    admins,
    adminGroups,
    cookieSecure,
    trustProxy,
    mcp,
    staticDir,
    maxImportBytes
  }
}
