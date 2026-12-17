import {
  MCP_ERROR_CODES,
  MCP_TOKEN_MAX_DAYS,
  MCP_TOKEN_NAME_MAX,
  MCP_TOKEN_PREFIX,
  type CreateMcpTokenRequest,
  type CreateMcpTokenResponse,
  type McpGrantInfo,
  type McpTokenInfo
} from '@shared/types/mcp'
import { IpcRequestError, invalidRequest } from '../../../main/ipc/errors'
import { FileDocumentBackend, type DocumentBackend } from '../../state/document-backend'
import { MAX_SUB_LENGTH } from '../../config'
import {
  ACCESS_TOKEN_PREFIX,
  PKCE_PATTERN,
  REFRESH_TOKEN_PREFIX,
  hashToken,
  randomId,
  randomToken,
  s256,
  safeEqual
} from './tokens'

export const CREDENTIALS_FILE = 'mcp-credentials.json'

const DAY_MS = 24 * 60 * 60 * 1000
/** OAuth access tokens live 1 hour. */
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000
/** Refresh tokens live 30 days (each use rotates them). */
export const REFRESH_TOKEN_TTL_MS = 30 * DAY_MS
/**
 * An OAuth grant works for at most 90 days after the user last authorized the client; then
 * the client must send them through sign-in and consent again (so access derived from a
 * stale sign-in, such as old OIDC groups, does not live on through refresh tokens).
 */
export const GRANT_MAX_AGE_MS = 90 * DAY_MS
/** Authorization codes: single use, 5 minutes, memory only. */
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000
/** Pending consent requests (the consent page's CSRF token): 10 minutes, memory only. */
export const PENDING_AUTHORIZATION_TTL_MS = 10 * 60 * 1000
export const MAX_CLIENTS = 1000
/**
 * A registered client nobody granted is forgotten after this long (dynamic registration is
 * open: unused registrations must not pile up, nor push out recent ones).
 */
export const UNGRANTED_CLIENT_TTL_MS = 24 * 60 * 60 * 1000
export const MAX_TOKENS_PER_USER = 100
const MAX_CONNECTION_IDS = 500
const MAX_CONNECTION_ID_LENGTH = 128
const LAST_USE_WRITE_DELAY_MS = 2000

/** Who a valid bearer token acts as (`authenticate`). */
export interface McpBearer {
  kind: 'oauth' | 'pat'
  sub: string
  /** PAT id, or OAuth grant id. */
  credentialId: string
  /** OAuth client_name, or the PAT name. */
  clientName: string
  /** OAuth client_id (oauth only). */
  clientId?: string
  connectionIds: string[] | null
  readOnly: boolean
}

/** An OAuth error (RFC 6749 §5.2 codes), raised by the code and refresh exchanges. */
export class OAuthError extends Error {
  override readonly name = 'OAuthError'

  constructor(
    readonly error:
      | 'invalid_request'
      | 'invalid_client'
      | 'invalid_grant'
      | 'unsupported_grant_type'
      | 'invalid_target'
      | 'invalid_client_metadata'
      | 'invalid_redirect_uri'
      | 'temporarily_unavailable',
    readonly description: string,
    readonly status = 400
  ) {
    super(description)
  }
}

export interface OAuthClient {
  clientId: string
  clientName: string
  redirectUris: string[]
  createdAt: string
  lastUsedAt: string | null
}

export interface TokenSet {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

/** A validated authorization request waiting for the user's consent. */
export interface AuthorizationParams {
  clientId: string
  redirectUri: string
  codeChallenge: string
  resource: string
  state: string | null
  scope: string
}

interface StoredToken {
  id: string
  sub: string
  name: string
  hash: string
  hint: string
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  lastUsedBy: string | null
  connectionIds: string[] | null
  readOnly: boolean
}

interface StoredGrant {
  id: string
  sub: string
  clientId: string
  createdAt: string
  /** When the user last authorized the client (consent or sign-in); absent = `createdAt`. */
  authorizedAt?: string
  lastUsedAt: string | null
  /**
   * The redirect URI the last code was sent to. A request to another one (e.g. another
   * loopback port) shows the consent page again. Absent in files written before it existed.
   */
  lastRedirectUri?: string
}

interface StoredAccessToken {
  hash: string
  grantId: string
  resource: string
  expiresAt: number
}

interface StoredRefreshToken {
  hash: string
  grantId: string
  resource: string
  expiresAt: number
  /** Already exchanged: presenting it again is a reuse (the grant is revoked). */
  used: boolean
}

interface CredentialsFile {
  version: 1
  clients: OAuthClient[]
  grants: StoredGrant[]
  accessTokens: StoredAccessToken[]
  refreshTokens: StoredRefreshToken[]
  tokens: StoredToken[]
  /** Shared state only: the pending authorization codes, by hash. */
  codes?: StoredCode[]
}

interface AuthorizationCode {
  params: AuthorizationParams
  sub: string
  grantId: string
  expiresAt: number
  used: boolean
}

interface StoredCode extends AuthorizationCode {
  hash: string
}

interface PendingAuthorization {
  params: AuthorizationParams
  sessionId: string
  expiresAt: number
}

export interface McpCredentialStoreOptions {
  /** Clock in ms (tests). */
  now?: () => number
  /** Delay of the write after a last-use update (default 2 s). */
  lastUseWriteDelayMs?: number
  /**
   * The shared state database (several replicas, features/server-replicas.md); absent = the
   * data folder. Shared, authorization codes are stored too (as hashes), since the token
   * request may reach another replica than the consent.
   */
  documents?: DocumentBackend
  /**
   * Whether a user may still use MCP credentials (exists, not disabled). Checked on every
   * bearer token and token request; default: everybody.
   */
  isUserActive?: (sub: string) => boolean
}

export type CredentialsListener = (subs: ReadonlySet<string>) => void

const iso = (ms: number): string => new Date(ms).toISOString()

/**
 * Credentials of MCP clients in server mode (features/mcp-server.md, "Authentication"),
 * persisted in `<dataDir>/mcp-credentials.json`:
 * - personal access tokens (`mgv_pat_…`): per user, expiring, optionally restricted to some
 *   connections or to reading;
 * - OAuth clients registered dynamically (RFC 7591), the users' grants (one per user and
 *   client, i.e. "connected clients"), access tokens (1 h, bound to a resource) and rotating
 *   refresh tokens (a reused one revokes the whole grant).
 * Only SHA-256 hashes of token values are kept; authorization codes and pending consents
 * live in memory.
 */
export class McpCredentialStore {
  private readonly store: DocumentBackend
  private readonly now: () => number
  private readonly lastUseWriteDelayMs: number
  private readonly isUserActive: (sub: string) => boolean
  private clients = new Map<string, OAuthClient>()
  private grants = new Map<string, StoredGrant>()
  private accessTokens = new Map<string, StoredAccessToken>()
  private refreshTokens = new Map<string, StoredRefreshToken>()
  private tokens = new Map<string, StoredToken>()
  /** PAT hash → id. */
  private tokenByHash = new Map<string, string>()
  private readonly codes = new Map<string, AuthorizationCode>()
  private readonly pending = new Map<string, PendingAuthorization>()
  private readonly listeners = new Set<CredentialsListener>()
  private writeTimer: ReturnType<typeof setTimeout> | undefined

  constructor(dataDir: string, options: McpCredentialStoreOptions = {}) {
    this.store = options.documents ?? new FileDocumentBackend(dataDir)
    this.now = options.now ?? (() => Date.now())
    this.lastUseWriteDelayMs = options.lastUseWriteDelayMs ?? LAST_USE_WRITE_DELAY_MS
    this.isUserActive = options.isUserActive ?? (() => true)
  }

  /** The grant is past `GRANT_MAX_AGE_MS` since the user last authorized the client. */
  private isGrantStale(grant: StoredGrant): boolean {
    const authorizedAt = Date.parse(grant.authorizedAt ?? grant.createdAt)
    return Number.isNaN(authorizedAt) || this.now() - authorizedAt >= GRANT_MAX_AGE_MS
  }

  async load(): Promise<void> {
    const raw = (await this.store.read(CREDENTIALS_FILE, null)) as Partial<CredentialsFile> | null
    const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
    this.clients = new Map(
      list<OAuthClient>(raw?.clients)
        .filter((c) => typeof c?.clientId === 'string' && Array.isArray(c.redirectUris))
        .map((c) => [c.clientId, c])
    )
    this.grants = new Map(
      list<StoredGrant>(raw?.grants)
        .filter((g) => typeof g?.id === 'string' && this.clients.has(g.clientId))
        .map((g) => [g.id, g])
    )
    this.accessTokens = new Map(
      list<StoredAccessToken>(raw?.accessTokens)
        .filter((t) => typeof t?.hash === 'string' && this.grants.has(t.grantId))
        .map((t) => [t.hash, t])
    )
    this.refreshTokens = new Map(
      list<StoredRefreshToken>(raw?.refreshTokens)
        .filter((t) => typeof t?.hash === 'string' && this.grants.has(t.grantId))
        .map((t) => [t.hash, t])
    )
    this.tokens = new Map(
      list<StoredToken>(raw?.tokens)
        .filter((t) => typeof t?.id === 'string' && typeof t.hash === 'string')
        .map((t) => [t.id, t])
    )
    this.tokenByHash = new Map([...this.tokens.values()].map((t) => [t.hash, t.id]))
    if (this.store.shared) {
      this.codes.clear()
      for (const code of list<StoredCode>(raw?.codes)) {
        if (typeof code?.hash === 'string' && this.grants.has(code.grantId)) {
          const { hash, ...entry } = code
          this.codes.set(hash, entry)
        }
      }
    }
    this.prune()
  }

  /**
   * Takes the latest version if another replica changed the credentials (shared state; call
   * before `authenticate`). Last-use times not written yet are kept.
   */
  async sync(): Promise<void> {
    if (!(await this.store.isStale(CREDENTIALS_FILE))) return
    // Again under the lock: a write of this process may have been in flight.
    await this.store.exclusive(CREDENTIALS_FILE, () => this.syncNow())
  }

  private async syncNow(): Promise<void> {
    if (!(await this.store.isStale(CREDENTIALS_FILE))) return
    const before = this.subs()
    const tokens = new Map([...this.tokens].map(([id, t]) => [id, { ...t }]))
    const grants = new Map([...this.grants].map(([id, g]) => [id, g.lastUsedAt]))
    const clients = new Map([...this.clients].map(([id, c]) => [id, c.lastUsedAt]))
    await this.load()
    const later = (a: string | null, b: string | null | undefined): boolean =>
      b !== undefined && b !== null && (a === null || b > a)
    for (const token of this.tokens.values()) {
      const old = tokens.get(token.id)
      if (old && later(token.lastUsedAt, old.lastUsedAt)) {
        token.lastUsedAt = old.lastUsedAt
        token.lastUsedBy = old.lastUsedBy
      }
    }
    for (const grant of this.grants.values()) {
      const old = grants.get(grant.id)
      if (later(grant.lastUsedAt, old)) grant.lastUsedAt = old ?? null
    }
    for (const client of this.clients.values()) {
      const old = clients.get(client.clientId)
      if (later(client.lastUsedAt, old)) client.lastUsedAt = old ?? null
    }
    this.emit(new Set([...before, ...this.subs()]))
  }

  private subs(): Set<string> {
    const subs = new Set<string>()
    for (const token of this.tokens.values()) subs.add(token.sub)
    for (const grant of this.grants.values()) subs.add(grant.sub)
    return subs
  }

  /** Runs a change on the latest credentials: shared, under the cross-replica lock. */
  private atomically<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.store.shared) return fn()
    return this.store.exclusive(CREDENTIALS_FILE, async () => {
      await this.syncNow()
      return fn()
    })
  }

  /** Writes a pending last-use update now (shutdown). */
  async flush(): Promise<void> {
    if (this.writeTimer === undefined) return
    clearTimeout(this.writeTimer)
    this.writeTimer = undefined
    await this.atomically(() => this.persist())
  }

  // -------------------------------------------------------------------------------------
  // Personal access tokens

  private async createTokenNow(
    sub: string,
    request: CreateMcpTokenRequest
  ): Promise<CreateMcpTokenResponse> {
    const name = typeof request.name === 'string' ? request.name.trim() : ''
    if (name === '' || name.length > MCP_TOKEN_NAME_MAX) {
      throw invalidRequest(`name must be 1 to ${MCP_TOKEN_NAME_MAX} characters`)
    }
    const days = request.expiresInDays
    if (!Number.isInteger(days) || days < 1 || days > MCP_TOKEN_MAX_DAYS) {
      throw invalidRequest(`expiresInDays must be an integer from 1 to ${MCP_TOKEN_MAX_DAYS}`)
    }
    if (typeof request.readOnly !== 'boolean') throw invalidRequest('readOnly must be a boolean')
    let connectionIds: string[] | null = null
    if (request.connectionIds !== null) {
      if (
        !Array.isArray(request.connectionIds) ||
        request.connectionIds.length > MAX_CONNECTION_IDS ||
        !request.connectionIds.every(
          (id) => typeof id === 'string' && id !== '' && id.length <= MAX_CONNECTION_ID_LENGTH
        )
      ) {
        throw invalidRequest('connectionIds must be null or an array of connection ids')
      }
      connectionIds = [...new Set(request.connectionIds)].sort()
    }
    if (sub === '' || sub.length > MAX_SUB_LENGTH) throw invalidRequest('Invalid user')
    if ([...this.tokens.values()].filter((t) => t.sub === sub).length >= MAX_TOKENS_PER_USER) {
      throw invalidRequest(`At most ${MAX_TOKENS_PER_USER} tokens per user`)
    }

    const value = randomToken(MCP_TOKEN_PREFIX)
    const at = this.now()
    const stored: StoredToken = {
      id: randomId(),
      sub,
      name,
      hash: hashToken(value),
      hint: value.slice(-4),
      createdAt: iso(at),
      expiresAt: iso(at + days * DAY_MS),
      lastUsedAt: null,
      lastUsedBy: null,
      connectionIds,
      readOnly: request.readOnly
    }
    await this.mutate([sub], () => {
      this.tokens.set(stored.id, stored)
      this.tokenByHash.set(stored.hash, stored.id)
    })
    return { token: tokenInfo(stored), value }
  }

  /** Tokens of one user, or of everybody (admins), newest first. Never the values. */
  listTokens(sub?: string): McpTokenInfo[] {
    return [...this.tokens.values()]
      .filter((t) => sub === undefined || t.sub === sub)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .map(tokenInfo)
  }

  /** Revokes a token; with `ownerSub`, only one of that user's. */
  private async revokeTokenNow(id: string, ownerSub?: string): Promise<void> {
    const token = this.tokens.get(id)
    if (!token || (ownerSub !== undefined && token.sub !== ownerSub)) {
      throw new IpcRequestError(MCP_ERROR_CODES.notFound, 'Unknown token')
    }
    await this.mutate([token.sub], () => {
      this.tokens.delete(id)
      this.tokenByHash.delete(token.hash)
    })
  }

  // -------------------------------------------------------------------------------------
  // Grants (connected clients)

  listGrants(sub?: string): McpGrantInfo[] {
    return [...this.grants.values()]
      .filter((g) => sub === undefined || g.sub === sub)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .map((g) => ({
        id: g.id,
        sub: g.sub,
        clientId: g.clientId,
        clientName: this.clients.get(g.clientId)?.clientName ?? g.clientId,
        createdAt: g.createdAt,
        lastUsedAt: g.lastUsedAt
      }))
  }

  /** Revokes a grant with every access and refresh token issued under it. */
  private async revokeGrantNow(id: string, ownerSub?: string): Promise<void> {
    const grant = this.grants.get(id)
    if (!grant || (ownerSub !== undefined && grant.sub !== ownerSub)) {
      throw new IpcRequestError(MCP_ERROR_CODES.notFound, 'Unknown client')
    }
    await this.mutate([grant.sub], () => this.dropGrant(id))
  }

  /** A removed or disabled user: every grant and token of theirs is revoked. */
  private async revokeAllForNow(sub: string): Promise<void> {
    await this.mutate([sub], () => {
      for (const grant of [...this.grants.values()]) if (grant.sub === sub) this.dropGrant(grant.id)
      for (const token of [...this.tokens.values()]) {
        if (token.sub !== sub) continue
        this.tokens.delete(token.id)
        this.tokenByHash.delete(token.hash)
      }
      for (const [key, code] of this.codes) if (code.sub === sub) this.codes.delete(key)
    })
  }

  // -------------------------------------------------------------------------------------
  // Bearer tokens

  /**
   * Who `token` acts as: null when it is unknown, expired, revoked, its user is no longer
   * active (removed, disabled) or, for OAuth access tokens, its grant is too old or it was
   * issued for another resource (audience) than `resource`.
   */
  authenticate(token: string, resource: string): McpBearer | null {
    if (typeof token !== 'string' || token.length > 512) return null
    const at = this.now()
    const hash = hashToken(token)
    if (token.startsWith(MCP_TOKEN_PREFIX)) {
      const id = this.tokenByHash.get(hash)
      const stored = id === undefined ? undefined : this.tokens.get(id)
      if (!stored || !safeEqual(stored.hash, hash)) return null
      if (Date.parse(stored.expiresAt) <= at) return null
      if (!this.isUserActive(stored.sub)) return null
      return {
        kind: 'pat',
        sub: stored.sub,
        credentialId: stored.id,
        clientName: stored.name,
        connectionIds: stored.connectionIds === null ? null : [...stored.connectionIds],
        readOnly: stored.readOnly
      }
    }
    if (token.startsWith(ACCESS_TOKEN_PREFIX)) {
      const stored = this.accessTokens.get(hash)
      if (!stored || !safeEqual(stored.hash, hash) || stored.expiresAt <= at) return null
      if (!sameResource(stored.resource, resource)) return null
      const grant = this.grants.get(stored.grantId)
      const client = grant ? this.clients.get(grant.clientId) : undefined
      if (!grant || !client) return null
      if (this.isGrantStale(grant) || !this.isUserActive(grant.sub)) return null
      return {
        kind: 'oauth',
        sub: grant.sub,
        credentialId: grant.id,
        clientName: client.clientName,
        clientId: client.clientId,
        connectionIds: null,
        readOnly: false
      }
    }
    return null
  }

  /** Records the last use of a credential and the client that used it (written later). */
  recordUse(bearer: McpBearer, client: string): void {
    const at = iso(this.now())
    if (bearer.kind === 'pat') {
      const token = this.tokens.get(bearer.credentialId)
      if (!token) return
      token.lastUsedAt = at
      token.lastUsedBy = client.slice(0, 200)
    } else {
      const grant = this.grants.get(bearer.credentialId)
      if (!grant) return
      grant.lastUsedAt = at
      const stored = this.clients.get(grant.clientId)
      if (stored) stored.lastUsedAt = at
    }
    this.scheduleWrite()
  }

  // -------------------------------------------------------------------------------------
  // OAuth: clients, consent, codes, tokens

  /** Dynamic client registration (RFC 7591); redirect URIs are already validated. */
  private async registerClientNow(
    clientName: string,
    redirectUris: string[]
  ): Promise<OAuthClient> {
    // Clients nobody granted expire by age; recent registrations are never pushed out.
    const granted = new Set([...this.grants.values()].map((g) => g.clientId))
    const cutoff = this.now() - UNGRANTED_CLIENT_TTL_MS
    const expired = [...this.clients.values()]
      .filter((c) => !granted.has(c.clientId) && Date.parse(c.createdAt) <= cutoff)
      .map((c) => c.clientId)
    if (this.clients.size - expired.length >= MAX_CLIENTS) {
      throw new OAuthError('temporarily_unavailable', 'Too many registered clients', 503)
    }
    const client: OAuthClient = {
      clientId: `mgv_client_${randomId()}`,
      clientName,
      redirectUris: [...redirectUris],
      createdAt: iso(this.now()),
      lastUsedAt: null
    }
    await this.mutate([], () => {
      for (const id of expired) this.clients.delete(id)
      this.clients.set(client.clientId, client)
    })
    return { ...client, redirectUris: [...client.redirectUris] }
  }

  getClient(clientId: string): OAuthClient | undefined {
    const client = this.clients.get(clientId)
    return client ? { ...client, redirectUris: [...client.redirectUris] } : undefined
  }

  /** The user's live grant for a client, if any. */
  findGrant(sub: string, clientId: string): McpGrantInfo | undefined {
    return this.listGrants(sub).find((g) => g.clientId === clientId)
  }

  /**
   * True when the user's grant for the client last sent a code to exactly `redirectUri`:
   * only then may a new code be issued without showing the consent page again.
   */
  grantUsedRedirect(sub: string, clientId: string, redirectUri: string): boolean {
    const grant = [...this.grants.values()].find((g) => g.sub === sub && g.clientId === clientId)
    return grant?.lastRedirectUri !== undefined && grant.lastRedirectUri === redirectUri
  }

  /** Keeps a validated authorization request for the consent page; returns its id. */
  createPendingAuthorization(sessionId: string, params: AuthorizationParams): string {
    this.prunePending()
    const id = randomToken()
    this.pending.set(id, {
      params: { ...params },
      sessionId,
      expiresAt: this.now() + PENDING_AUTHORIZATION_TTL_MS
    })
    return id
  }

  /** Takes (single use) a pending authorization of this session; undefined if unknown. */
  takePendingAuthorization(id: string, sessionId: string): AuthorizationParams | undefined {
    const entry = this.pending.get(id)
    if (!entry) return undefined
    this.pending.delete(id)
    if (entry.expiresAt <= this.now() || !safeEqual(entry.sessionId, sessionId)) return undefined
    return entry.params
  }

  /**
   * Issues an authorization code for a consented request: creates the user's grant for the
   * client if needed (one per user and client).
   */
  private async issueCodeNow(sub: string, params: AuthorizationParams): Promise<string> {
    if (!this.clients.has(params.clientId)) {
      throw new OAuthError('invalid_client', 'Unknown client', 401)
    }
    let grant = [...this.grants.values()].find(
      (g) => g.sub === sub && g.clientId === params.clientId
    )
    if (!grant) {
      const created: StoredGrant = {
        id: randomId(),
        sub,
        clientId: params.clientId,
        createdAt: iso(this.now()),
        authorizedAt: iso(this.now()),
        lastUsedAt: null,
        lastRedirectUri: params.redirectUri
      }
      await this.mutate([sub], () => this.grants.set(created.id, created))
      grant = created
    } else {
      // Authorized again (signed in): the grant's maximum age starts over.
      const renewed = grant
      await this.mutate([sub], () => {
        renewed.authorizedAt = iso(this.now())
      })
    }
    if (grant.lastRedirectUri !== params.redirectUri) {
      const current = grant
      await this.mutate([sub], () => {
        current.lastRedirectUri = params.redirectUri
      })
    }
    this.pruneCodes()
    const code = randomToken()
    this.codes.set(hashToken(code), {
      params: { ...params },
      sub,
      grantId: grant.id,
      expiresAt: this.now() + AUTHORIZATION_CODE_TTL_MS,
      used: false
    })
    if (this.store.shared) await this.persist()
    return code
  }

  /** `grant_type=authorization_code` with PKCE (S256). */
  private async exchangeCodeNow(input: {
    code: string
    clientId: string
    redirectUri: string
    codeVerifier: string
    resource?: string
  }): Promise<TokenSet> {
    const entry = this.codes.get(hashToken(input.code))
    if (!entry) throw new OAuthError('invalid_grant', 'Unknown or expired authorization code')
    if (entry.used) {
      // A code used twice: whatever it issued is revoked.
      this.codes.delete(hashToken(input.code))
      if (this.store.shared) await this.persist()
      const grant = this.grants.get(entry.grantId)
      if (grant) await this.mutate([grant.sub], () => this.dropGrantTokens(grant.id))
      throw new OAuthError('invalid_grant', 'Authorization code already used')
    }
    entry.used = true
    // Shared: the use is recorded at once, so a second use on another replica is detected.
    if (this.store.shared) await this.persist()
    if (entry.expiresAt <= this.now()) {
      throw new OAuthError('invalid_grant', 'Unknown or expired authorization code')
    }
    if (input.clientId !== entry.params.clientId) {
      throw new OAuthError('invalid_grant', 'The code was issued to another client')
    }
    if (input.redirectUri !== entry.params.redirectUri) {
      throw new OAuthError('invalid_grant', 'redirect_uri does not match the authorization request')
    }
    if (
      !PKCE_PATTERN.test(input.codeVerifier) ||
      !safeEqual(s256(input.codeVerifier), entry.params.codeChallenge)
    ) {
      throw new OAuthError('invalid_grant', 'Invalid code_verifier')
    }
    if (input.resource !== undefined && !sameResource(input.resource, entry.params.resource)) {
      throw new OAuthError('invalid_target', 'resource does not match the authorization request')
    }
    const grant = this.grants.get(entry.grantId)
    if (!grant || !this.isUserActive(grant.sub)) {
      throw new OAuthError('invalid_grant', 'Access revoked')
    }
    return this.issueTokens(entry.grantId, entry.params.resource)
  }

  /** `grant_type=refresh_token` with rotation; a reused refresh token revokes the grant. */
  private async refreshNow(input: {
    refreshToken: string
    clientId?: string
    resource?: string
  }): Promise<TokenSet> {
    const hash = hashToken(input.refreshToken)
    const stored = this.refreshTokens.get(hash)
    if (!stored) throw new OAuthError('invalid_grant', 'Unknown refresh token')
    const grant = this.grants.get(stored.grantId)
    if (!grant) throw new OAuthError('invalid_grant', 'Access revoked')
    if (stored.used) {
      await this.mutate([grant.sub], () => this.dropGrant(grant.id))
      throw new OAuthError('invalid_grant', 'Refresh token reused: access revoked')
    }
    if (stored.expiresAt <= this.now())
      throw new OAuthError('invalid_grant', 'Refresh token expired')
    if (!this.isUserActive(grant.sub)) throw new OAuthError('invalid_grant', 'Access revoked')
    if (this.isGrantStale(grant)) {
      // Too long since the user authorized the client: sign in and consent again.
      await this.mutate([grant.sub], () => this.dropGrantTokens(grant.id))
      throw new OAuthError('invalid_grant', 'Authorization expired: sign in again')
    }
    if (input.clientId !== undefined && input.clientId !== grant.clientId) {
      throw new OAuthError('invalid_grant', 'The refresh token was issued to another client')
    }
    if (input.resource !== undefined && !sameResource(input.resource, stored.resource)) {
      throw new OAuthError('invalid_target', 'resource does not match the grant')
    }
    stored.used = true
    return this.issueTokens(grant.id, stored.resource)
  }

  /**
   * Token revocation (RFC 7009): an access token dies alone; a refresh token takes every
   * token of its grant with it (the grant itself, i.e. the consent, stays). Unknown values
   * are ignored.
   */
  private async revokeTokenValueNow(value: string): Promise<void> {
    const hash = hashToken(value)
    const access = this.accessTokens.get(hash)
    if (access) {
      const sub = this.grants.get(access.grantId)?.sub
      await this.mutate(sub ? [sub] : [], () => this.accessTokens.delete(hash))
      return
    }
    const refresh = this.refreshTokens.get(hash)
    if (refresh) {
      const sub = this.grants.get(refresh.grantId)?.sub
      await this.mutate(sub ? [sub] : [], () => this.dropGrantTokens(refresh.grantId))
    }
  }

  createToken(sub: string, request: CreateMcpTokenRequest): Promise<CreateMcpTokenResponse> {
    return this.atomically(() => this.createTokenNow(sub, request))
  }

  /** Revokes a token; with `ownerSub`, only one of that user's. */
  revokeToken(id: string, ownerSub?: string): Promise<void> {
    return this.atomically(() => this.revokeTokenNow(id, ownerSub))
  }

  revokeGrant(id: string, ownerSub?: string): Promise<void> {
    return this.atomically(() => this.revokeGrantNow(id, ownerSub))
  }

  revokeAllFor(sub: string): Promise<void> {
    return this.atomically(() => this.revokeAllForNow(sub))
  }

  /** Dynamic client registration (RFC 7591); redirect URIs are already validated. */
  registerClient(clientName: string, redirectUris: string[]): Promise<OAuthClient> {
    return this.atomically(() => this.registerClientNow(clientName, redirectUris))
  }

  /** Issues an authorization code for a consented request (see `issueCodeNow`). */
  issueCode(sub: string, params: AuthorizationParams): Promise<string> {
    return this.atomically(() => this.issueCodeNow(sub, params))
  }

  /** `grant_type=authorization_code` with PKCE (S256). */
  exchangeCode(input: {
    code: string
    clientId: string
    redirectUri: string
    codeVerifier: string
    resource?: string
  }): Promise<TokenSet> {
    return this.atomically(() => this.exchangeCodeNow(input))
  }

  /** `grant_type=refresh_token` with rotation; a reused refresh token revokes the grant. */
  refresh(input: {
    refreshToken: string
    clientId?: string
    resource?: string
  }): Promise<TokenSet> {
    return this.atomically(() => this.refreshNow(input))
  }

  /** Token revocation (RFC 7009), see `revokeTokenValueNow`. */
  revokeTokenValue(value: string): Promise<void> {
    return this.atomically(() => this.revokeTokenValueNow(value))
  }

  onChange(listener: CredentialsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // -------------------------------------------------------------------------------------

  private async issueTokens(grantId: string, resource: string): Promise<TokenSet> {
    const at = this.now()
    const accessToken = randomToken(ACCESS_TOKEN_PREFIX)
    const refreshToken = randomToken(REFRESH_TOKEN_PREFIX)
    await this.mutate([], () => {
      this.accessTokens.set(hashToken(accessToken), {
        hash: hashToken(accessToken),
        grantId,
        resource,
        expiresAt: at + ACCESS_TOKEN_TTL_MS
      })
      this.refreshTokens.set(hashToken(refreshToken), {
        hash: hashToken(refreshToken),
        grantId,
        resource,
        expiresAt: at + REFRESH_TOKEN_TTL_MS,
        used: false
      })
    })
    return { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_MS / 1000 }
  }

  private dropGrant(id: string): void {
    this.grants.delete(id)
    this.dropGrantTokens(id)
    for (const [key, code] of this.codes) if (code.grantId === id) this.codes.delete(key)
  }

  private dropGrantTokens(grantId: string): void {
    for (const [hash, token] of this.accessTokens) {
      if (token.grantId === grantId) this.accessTokens.delete(hash)
    }
    for (const [hash, token] of this.refreshTokens) {
      if (token.grantId === grantId) this.refreshTokens.delete(hash)
    }
  }

  /** Drops expired access and refresh tokens. */
  private prune(): void {
    const at = this.now()
    for (const [hash, token] of this.accessTokens) {
      if (token.expiresAt <= at) this.accessTokens.delete(hash)
    }
    for (const [hash, token] of this.refreshTokens) {
      if (token.expiresAt <= at) this.refreshTokens.delete(hash)
    }
  }

  private pruneCodes(): void {
    const at = this.now()
    for (const [key, code] of this.codes) if (code.expiresAt <= at) this.codes.delete(key)
  }

  private prunePending(): void {
    const at = this.now()
    for (const [key, entry] of this.pending) if (entry.expiresAt <= at) this.pending.delete(key)
  }

  private snapshot(): CredentialsFile {
    return {
      version: 1,
      clients: [...this.clients.values()],
      grants: [...this.grants.values()],
      accessTokens: [...this.accessTokens.values()],
      refreshTokens: [...this.refreshTokens.values()],
      tokens: [...this.tokens.values()],
      ...(this.store.shared
        ? { codes: [...this.codes].map(([hash, code]): StoredCode => ({ hash, ...code })) }
        : {})
    }
  }

  private persist(): Promise<void> {
    return this.store.write(CREDENTIALS_FILE, this.snapshot())
  }

  private scheduleWrite(): void {
    if (this.writeTimer !== undefined) return
    this.writeTimer = setTimeout(() => {
      this.writeTimer = undefined
      this.atomically(() => this.persist()).catch((error: unknown) => {
        console.error('[mcp] cannot write the credentials', error)
      })
    }, this.lastUseWriteDelayMs)
    this.writeTimer.unref()
  }

  /** Applies a change in memory, writes the file and tells listeners whose credentials changed. */
  private async mutate(subs: readonly string[], change: () => void): Promise<void> {
    change()
    this.prune()
    if (this.writeTimer !== undefined) {
      clearTimeout(this.writeTimer)
      this.writeTimer = undefined
    }
    await this.persist()
    if (subs.length > 0) this.emit(new Set(subs))
  }

  private emit(affected: ReadonlySet<string>): void {
    if (affected.size === 0) return
    for (const listener of [...this.listeners]) {
      try {
        listener(affected)
      } catch (error) {
        console.error('[mcp] credentials listener failed', error)
      }
    }
  }
}

function tokenInfo(token: StoredToken): McpTokenInfo {
  return {
    id: token.id,
    sub: token.sub,
    name: token.name,
    createdAt: token.createdAt,
    expiresAt: token.expiresAt,
    lastUsedAt: token.lastUsedAt,
    lastUsedBy: token.lastUsedBy,
    connectionIds: token.connectionIds === null ? null : [...token.connectionIds],
    readOnly: token.readOnly,
    hint: token.hint
  }
}

/** Resource indicators compare without a trailing slash. */
export function sameResource(a: string, b: string): boolean {
  return a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
}
