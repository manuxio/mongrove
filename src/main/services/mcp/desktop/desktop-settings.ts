import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  MCP_DEFAULT_DESKTOP_LIMITS,
  MCP_DEFAULT_PORT,
  MCP_DESKTOP_TOKEN_PREFIX,
  MCP_LIMIT_BOUNDS,
  MCP_MAX_PORT,
  MCP_MIN_PORT,
  type McpDesktopClient,
  type McpDesktopLimits,
  type McpDesktopUpdate
} from '@shared/types/mcp'
import { invalidRequest } from '../../../ipc/errors'
import { JsonStore } from '../../../storage/json-store'
import type { Encryptor } from '../../secrets/secret-store'
import { isPlainObject } from '../../settings/settings-validation'

export const MCP_DESKTOP_FILE = 'mcp-desktop.json'
const FILE_VERSION = 1
/** Most clients remembered (the oldest seen is dropped). */
export const MAX_ALLOWED_CLIENTS = 100
export const MAX_CLIENT_NAME = 100

/** The persisted MCP settings of the desktop app (the token separately, encrypted). */
export interface McpDesktopSettings {
  enabled: boolean
  paused: boolean
  port: number
  limits: McpDesktopLimits
  clients: McpDesktopClient[]
}

export function defaultDesktopSettings(): McpDesktopSettings {
  return {
    enabled: false,
    paused: false,
    port: MCP_DEFAULT_PORT,
    limits: { ...MCP_DEFAULT_DESKTOP_LIMITS },
    clients: []
  }
}

/** A new bearer token: `mgv_` + 32 random bytes (base64url). */
export function generateToken(): string {
  return `${MCP_DESKTOP_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

/** Constant-time comparison (hashes first, so lengths never leak). */
export function tokensEqual(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function isValidPort(value: unknown): value is number {
  return isInt(value, MCP_MIN_PORT, MCP_MAX_PORT)
}

/** A client name as shown and stored: one line, at most 100 characters. */
export function cleanClientName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  // Control characters (C0, DEL, C1) become spaces.
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()
  return name === '' ? null : name.slice(0, MAX_CLIENT_NAME)
}

function sanitizeLimits(raw: unknown): McpDesktopLimits {
  const limits = { ...MCP_DEFAULT_DESKTOP_LIMITS }
  if (!isPlainObject(raw)) return limits
  for (const key of Object.keys(MCP_LIMIT_BOUNDS) as (keyof McpDesktopLimits)[]) {
    const { min, max } = MCP_LIMIT_BOUNDS[key]
    const value = raw[key]
    if (isInt(value, min, max)) limits[key] = value
  }
  return limits
}

function sanitizeClients(raw: unknown): McpDesktopClient[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const clients: McpDesktopClient[] = []
  for (const item of raw as unknown[]) {
    if (!isPlainObject(item)) continue
    const name = cleanClientName(item['name'])
    const approvedAt = item['approvedAt']
    if (name === null || seen.has(name) || typeof approvedAt !== 'string') continue
    seen.add(name)
    const version = typeof item['version'] === 'string' ? item['version'].slice(0, 50) : null
    const lastSeenAt = typeof item['lastSeenAt'] === 'string' ? item['lastSeenAt'] : null
    clients.push({ name, version, approvedAt, lastSeenAt })
  }
  return clients.slice(0, MAX_ALLOWED_CLIENTS)
}

/** Settings read from disk; anything invalid falls back to its default. */
export function sanitizeDesktopSettings(raw: unknown): McpDesktopSettings {
  const settings = defaultDesktopSettings()
  if (!isPlainObject(raw)) return settings
  if (typeof raw['enabled'] === 'boolean') settings.enabled = raw['enabled']
  if (typeof raw['paused'] === 'boolean') settings.paused = raw['paused']
  if (isValidPort(raw['port'])) settings.port = raw['port']
  settings.limits = sanitizeLimits(raw['limits'])
  settings.clients = sanitizeClients(raw['clients'])
  return settings
}

/** `mcp:desktopUpdate` request: unknown fields are refused. */
export function validateDesktopUpdate(raw: unknown): McpDesktopUpdate {
  if (!isPlainObject(raw)) throw invalidRequest('The request must be an object')
  const update: McpDesktopUpdate = {}
  for (const key of Object.keys(raw)) {
    if (!['enabled', 'paused', 'port', 'limits'].includes(key)) {
      throw invalidRequest(`Unknown field: ${key}`)
    }
  }
  for (const key of ['enabled', 'paused'] as const) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== 'boolean') throw invalidRequest(`${key} must be a boolean`)
    update[key] = raw[key]
  }
  if (raw['port'] !== undefined) {
    if (!isValidPort(raw['port'])) {
      throw invalidRequest(`port must be an integer from ${MCP_MIN_PORT} to ${MCP_MAX_PORT}`)
    }
    update.port = raw['port']
  }
  if (raw['limits'] !== undefined) {
    const limits = raw['limits']
    if (!isPlainObject(limits)) throw invalidRequest('limits must be an object')
    const result: Partial<McpDesktopLimits> = {}
    for (const key of Object.keys(limits)) {
      if (!(key in MCP_LIMIT_BOUNDS)) throw invalidRequest(`Unknown limit: ${key}`)
      const name = key as keyof McpDesktopLimits
      const { min, max } = MCP_LIMIT_BOUNDS[name]
      if (!isInt(limits[key], min, max)) {
        throw invalidRequest(`limits.${key} must be an integer from ${min} to ${max}`)
      }
      result[name] = limits[key]
    }
    update.limits = result
  }
  return update
}

interface StoredFile {
  version: number
  settings: McpDesktopSettings
  /** The token encrypted with `safeStorage`, base64; null when not persisted. */
  token: string | null
}

export type DesktopSettingsListener = (settings: McpDesktopSettings) => void

export interface McpDesktopSettingsStoreOptions {
  newToken?: () => string
  now?: () => Date
}

/**
 * Settings › MCP server of the desktop app, in `<userData>/mcp-desktop.json`: on/off, pause,
 * port, limits and the allowed clients. The bearer token is encrypted with the OS secure
 * storage (`safeStorage`); without one, it lives in memory only and changes at every start.
 * It is never logged.
 */
export class McpDesktopSettingsStore {
  private readonly store: JsonStore
  private settings = defaultDesktopSettings()
  private currentToken = ''
  private readonly listeners = new Set<DesktopSettingsListener>()
  private readonly newToken: () => string
  private readonly now: () => Date

  constructor(
    dir: string,
    private readonly encryptor: Encryptor,
    options: McpDesktopSettingsStoreOptions = {}
  ) {
    this.store = new JsonStore(dir)
    this.newToken = options.newToken ?? generateToken
    this.now = options.now ?? (() => new Date())
  }

  /** True when the token survives a restart (encrypted on disk). */
  get tokenPersistent(): boolean {
    return this.encryptor.isAvailable()
  }

  async load(): Promise<void> {
    const raw = await this.store.read(MCP_DESKTOP_FILE, null)
    const file = isPlainObject(raw) ? raw : {}
    this.settings = sanitizeDesktopSettings(file['settings'])
    const stored = typeof file['token'] === 'string' ? file['token'] : null
    let token: string | null = null
    if (stored !== null && this.encryptor.isAvailable()) {
      try {
        token = this.encryptor.decrypt(Buffer.from(stored, 'base64'))
      } catch {
        token = null
      }
    }
    if (token === null || !token.startsWith(MCP_DESKTOP_TOKEN_PREFIX)) {
      this.currentToken = this.newToken()
      await this.persist()
    } else {
      this.currentToken = token
    }
  }

  get(): McpDesktopSettings {
    return structuredClone(this.settings)
  }

  token(): string {
    return this.currentToken
  }

  /** Last 4 characters of the token. */
  tokenHint(): string {
    return this.currentToken.slice(-4)
  }

  /** Constant-time check of a presented bearer token. */
  checkToken(presented: string): boolean {
    return this.currentToken !== '' && tokensEqual(presented, this.currentToken)
  }

  async update(update: McpDesktopUpdate): Promise<McpDesktopSettings> {
    const next = structuredClone(this.settings)
    if (update.enabled !== undefined) next.enabled = update.enabled
    if (update.paused !== undefined) next.paused = update.paused
    if (update.port !== undefined) next.port = update.port
    if (update.limits) next.limits = { ...next.limits, ...update.limits }
    await this.commit(next)
    return this.get()
  }

  async rotateToken(): Promise<void> {
    this.currentToken = this.newToken()
    await this.commit(this.settings)
  }

  isAllowed(name: string): boolean {
    return this.settings.clients.some((client) => client.name === name)
  }

  /** Remembers an allowed client (or refreshes its version and last-seen time). */
  async allowClient(name: string, version: string | null): Promise<void> {
    const at = this.now().toISOString()
    const others = this.settings.clients.filter((client) => client.name !== name)
    const existing = this.settings.clients.find((client) => client.name === name)
    const client: McpDesktopClient = {
      name,
      version: version?.slice(0, 50) ?? null,
      approvedAt: existing?.approvedAt ?? at,
      lastSeenAt: at
    }
    await this.commit({
      ...this.settings,
      clients: [client, ...others].slice(0, MAX_ALLOWED_CLIENTS)
    })
  }

  /** Updates the last-seen time of an allowed client (not written more than once a minute). */
  touchClient(name: string): void {
    const client = this.settings.clients.find((c) => c.name === name)
    if (!client) return
    const now = this.now()
    const last = client.lastSeenAt ? Date.parse(client.lastSeenAt) : 0
    if (now.getTime() - last < 60_000) return
    void this.commit({
      ...this.settings,
      clients: this.settings.clients.map((c) =>
        c.name === name ? { ...c, lastSeenAt: now.toISOString() } : c
      )
    }).catch(() => undefined)
  }

  async revokeClient(name: string): Promise<boolean> {
    if (!this.isAllowed(name)) return false
    await this.commit({
      ...this.settings,
      clients: this.settings.clients.filter((client) => client.name !== name)
    })
    return true
  }

  onChange(listener: DesktopSettingsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private async commit(next: McpDesktopSettings): Promise<void> {
    this.settings = next
    await this.persist()
    for (const listener of [...this.listeners]) {
      try {
        listener(this.get())
      } catch (error) {
        console.error('[mcp] settings listener failed', error)
      }
    }
  }

  private async persist(): Promise<void> {
    let token: string | null = null
    if (this.encryptor.isAvailable() && this.currentToken !== '') {
      token = this.encryptor.encrypt(this.currentToken).toString('base64')
    }
    const file: StoredFile = { version: FILE_VERSION, settings: this.settings, token }
    await this.store.write(MCP_DESKTOP_FILE, file)
  }
}
