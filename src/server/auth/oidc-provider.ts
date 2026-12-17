/**
 * OpenID Connect sign-in (`MONGROVE_AUTH=oidc`, features/server-mode.md, "OpenID Connect
 * provider"): authorization code flow with PKCE (S256), `state` and `nonce`, through
 * openid-client. The ID token is validated (signature from the provider's JWKS, `iss`,
 * `aud`, `exp`/`iat` with the configured clock tolerance, `nonce`); the profile and the
 * groups claim come from the ID token and, when needed, the UserInfo endpoint.
 *
 * Nothing is stored on disk: the pending sign-ins live in memory for 10 minutes, bound to the
 * browser by an HttpOnly cookie, at most `MAX_OIDC_TRANSACTIONS_PER_ADDRESS` per client
 * address (a flood from one address only pushes out its own). Access and refresh tokens are dropped once the profile is
 * read (Mongrove never calls an API with them); only the ID token stays with the session,
 * in memory, as the `id_token_hint` of RP-initiated logout.
 */
import { randomBytes } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import * as client from 'openid-client'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { LanguageCode } from '@shared/locales/languages'
import {
  MAX_EMAIL_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SUB_LENGTH,
  OIDC_SIGNED_OUT_PATH,
  type OidcConfig
} from '../config'
import { RETURN_TO_PARAM, clientAddress, cookieOf, type TrustedProxies } from '../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../http/security-headers'
import type {
  AuthIdentity,
  AuthProvider,
  AuthRequest,
  SignInResult,
  SignOutRequest
} from './auth-provider'
import { sendAuthPage, type OidcSignInError } from './auth-page'
import { extractGroups, type Claims } from './oidc-groups'

/** Cookie binding a pending sign-in to the browser that started it. */
export const OIDC_TRANSACTION_COOKIE = 'mongrove_oidc'
/** The binding cookie with Secure cookies (`__Secure-`: it is scoped to `/auth`). */
export const SECURE_OIDC_TRANSACTION_COOKIE = '__Secure-mongrove_oidc'
/** How long the user has to sign in at the provider. */
export const OIDC_TRANSACTION_TTL_MS = 10 * 60 * 1000
/** Pending sign-ins kept at most (the oldest are dropped first). */
export const MAX_OIDC_TRANSACTIONS = 10_000
/** Pending sign-ins kept per client address (the oldest of that address go first). */
export const MAX_OIDC_TRANSACTIONS_PER_ADDRESS = 20
/** After a failed discovery, sign-ins fail at once for this long before trying again. */
const DISCOVERY_RETRY_MS = 5_000
/** Timeout of every request to the provider, in seconds. */
const REQUEST_TIMEOUT_SECONDS = 10
const BINDING_PATTERN = /^[A-Za-z0-9_-]{43}$/
/** Error codes of the provider (`error=` on the callback) that may appear in the log. */
const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/

interface Transaction {
  binding: string
  codeVerifier: string
  nonce: string
  next: string
  createdAt: number
  /** The client address that started it. */
  address: string
}

export interface OidcProviderOptions {
  config: OidcConfig
  cookieSecure: boolean
  /** Proxies whose `X-Forwarded-For` is trusted for the client's address (default: none). */
  trustedProxies?: TrustedProxies | null
  log: (message: string) => void
  now?: () => number
}

class SignInFailure extends Error {
  constructor(
    readonly page: OidcSignInError,
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

function errorSummary(error: unknown): string {
  // Only the class, code and message: never the cause or the response body, which may
  // carry tokens or claim values.
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    return `${error.name}${typeof code === 'string' ? ` ${code}` : ''}: ${error.message}`
  }
  return 'unknown error'
}

function stringClaim(claims: Claims | undefined, name: string, max: number): string | undefined {
  const value = claims?.[name]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return trimmed.length > max ? undefined : trimmed
}

export class OidcAuthProvider implements AuthProvider {
  readonly name = 'oidc' as const
  private readonly config: OidcConfig
  private readonly cookieSecure: boolean
  private readonly trustedProxies: TrustedProxies | null
  private readonly log: (message: string) => void
  private readonly now: () => number
  /** Pending sign-ins by `state`. */
  private readonly transactions = new Map<string, Transaction>()
  private discovery: Promise<client.Configuration> | undefined
  private lastFailure: { at: number; error: Error } | undefined

  constructor(options: OidcProviderOptions) {
    this.config = options.config
    this.cookieSecure = options.cookieSecure
    this.trustedProxies = options.trustedProxies ?? null
    this.log = options.log
    this.now = options.now ?? (() => Date.now())
  }

  /** Starts the discovery in the background, so the first sign-in does not wait for it. */
  prepare(): void {
    this.discover().then(
      () => this.log(`[auth] OpenID Connect provider ready: ${this.config.issuer}`),
      () => undefined // Already logged; retried at the next sign-in.
    )
  }

  /** The provider's metadata (discovery), cached; retried after a failure. */
  discover(): Promise<client.Configuration> {
    if (this.discovery) return this.discovery
    if (this.lastFailure && this.now() - this.lastFailure.at < DISCOVERY_RETRY_MS) {
      return Promise.reject(this.lastFailure.error)
    }
    const metadata: Partial<client.ClientMetadata> = {
      [client.clockTolerance]: this.config.clockToleranceSeconds
    }
    const discovery = client
      .discovery(
        new URL(this.config.issuer),
        this.config.clientId,
        metadata,
        this.clientAuthentication(),
        {
          timeout: REQUEST_TIMEOUT_SECONDS,
          ...(this.config.allowHttp ? { execute: [client.allowInsecureRequests] } : {})
        }
      )
      .then((configuration) => {
        configuration.timeout = REQUEST_TIMEOUT_SECONDS
        // Also verify the ID token's signature against the provider's JWKS (OpenID Connect
        // lets a client rely on TLS alone for tokens from the token endpoint; Mongrove may
        // talk to a plain-http provider on a trusted network, and checks anyway).
        client.enableNonRepudiationChecks(configuration)
        this.lastFailure = undefined
        return configuration
      })
      .catch((error: unknown) => {
        this.discovery = undefined
        this.lastFailure = {
          at: this.now(),
          error: error instanceof Error ? error : new Error(String(error))
        }
        this.log(
          `[auth] cannot read the OpenID Connect discovery document of ${this.config.issuer} ` +
            `(${errorSummary(error)}). Check MONGROVE_OIDC_ISSUER and the network.`
        )
        throw error
      })
    this.discovery = discovery
    return discovery
  }

  /**
   * How Mongrove authenticates at the token endpoint. `auto`: `client_secret_basic` when the
   * provider supports it (the OpenID Connect default), otherwise `client_secret_post`;
   * `none` without a secret (public client, PKCE only).
   */
  private clientAuthentication(): client.ClientAuth {
    const secret = this.config.clientSecret
    if (secret === undefined || this.config.tokenAuthMethod === 'none') return client.None()
    if (this.config.tokenAuthMethod === 'client_secret_basic') {
      return client.ClientSecretBasic(secret)
    }
    if (this.config.tokenAuthMethod === 'client_secret_post') return client.ClientSecretPost(secret)
    const basic = client.ClientSecretBasic(secret)
    const post = client.ClientSecretPost(secret)
    return (as, metadata, body, headers) => {
      const supported = as.token_endpoint_auth_methods_supported
      const useBasic = !supported || supported.includes('client_secret_basic')
      ;(useBasic ? basic : post)(as, metadata, body, headers)
    }
  }

  async start({ request, response, language, next }: AuthRequest): Promise<void> {
    let configuration: client.Configuration
    try {
      configuration = await this.discover()
    } catch {
      return this.sendError(response, language, 'unavailable', 502, next)
    }
    this.sweep()
    const existing = cookieOf(request, this.cookieName)
    // One binding per browser, reused, so sign-ins started in two tabs both complete.
    const binding =
      existing && BINDING_PATTERN.test(existing) ? existing : randomBytes(32).toString('base64url')
    const state = client.randomState()
    const nonce = client.randomNonce()
    const codeVerifier = client.randomPKCECodeVerifier()
    const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier)
    const address = clientAddress(request, this.trustedProxies)
    const mine = [...this.transactions].filter(([, t]) => t.address === address)
    for (const [oldest] of mine.slice(
      0,
      Math.max(0, mine.length - MAX_OIDC_TRANSACTIONS_PER_ADDRESS + 1)
    )) {
      this.transactions.delete(oldest)
    }
    while (this.transactions.size >= MAX_OIDC_TRANSACTIONS) {
      const oldest = this.transactions.keys().next().value
      if (oldest === undefined) break
      this.transactions.delete(oldest)
    }
    this.transactions.set(state, {
      binding,
      codeVerifier,
      nonce,
      next,
      createdAt: this.now(),
      address
    })
    const target = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.config.redirectUri,
      scope: this.config.scopes.join(' '),
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
      nonce
    })
    response.setHeader('Set-Cookie', this.bindingCookie(binding, OIDC_TRANSACTION_TTL_MS / 1000))
    setSecurityHeaders(response, PAGE_CSP)
    response.statusCode = 302
    response.setHeader('Location', target.href)
    response.setHeader('Cache-Control', 'no-store')
    response.end()
  }

  async complete({ request, response, language }: AuthRequest): Promise<SignInResult | null> {
    const params = new URL(request.url ?? '/', 'http://localhost').searchParams
    const state = params.get('state')
    const transaction = state === null ? undefined : this.transactions.get(state)
    // A pending sign-in is used once, whatever happens next.
    if (state !== null) this.transactions.delete(state)
    const binding = cookieOf(request, this.cookieName)
    if (
      state === null ||
      !transaction ||
      this.now() - transaction.createdAt > OIDC_TRANSACTION_TTL_MS ||
      binding !== transaction.binding
    ) {
      this.log('[auth] OpenID Connect callback refused: unknown, expired or foreign state')
      this.sendError(response, language, 'expired', 400, transaction?.next ?? '/')
      return null
    }
    const providerError = params.get('error')
    if (providerError !== null) {
      const code = ERROR_CODE_PATTERN.test(providerError) ? providerError : 'invalid error code'
      this.log(`[auth] the identity provider refused the sign-in: ${code}`)
      this.sendError(response, language, 'denied', 403, transaction.next)
      return null
    }
    try {
      const result = await this.exchange(params, transaction)
      return result
    } catch (error) {
      if (error instanceof SignInFailure) {
        this.log(`[auth] OpenID Connect sign-in failed: ${error.message}`)
        this.sendError(response, language, error.page, error.status, transaction.next)
        return null
      }
      throw error
    }
  }

  /** Code → tokens → validated identity. Throws `SignInFailure`. */
  private async exchange(params: URLSearchParams, transaction: Transaction): Promise<SignInResult> {
    let configuration: client.Configuration
    try {
      configuration = await this.discover()
    } catch (error) {
      throw new SignInFailure('unavailable', 502, `discovery: ${errorSummary(error)}`)
    }
    const currentUrl = new URL(this.config.redirectUri)
    currentUrl.search = params.toString()
    let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>
    try {
      tokens = await client.authorizationCodeGrant(configuration, currentUrl, {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: currentUrl.searchParams.get('state') ?? undefined,
        expectedNonce: transaction.nonce,
        idTokenExpected: true
      })
    } catch (error) {
      const network = error instanceof TypeError || (error as Error).name === 'TimeoutError'
      throw new SignInFailure(
        network ? 'unavailable' : 'invalid',
        network ? 502 : 400,
        `token exchange: ${errorSummary(error)}`
      )
    }
    const idClaims = tokens.claims() as Claims | undefined
    const idToken = tokens.id_token
    if (!idClaims || idToken === undefined) {
      throw new SignInFailure('invalid', 400, 'no ID token in the token response')
    }
    // An ID token issued "in the future" means the clocks disagree beyond the tolerance.
    const issuedAt = idClaims['iat']
    if (
      typeof issuedAt === 'number' &&
      issuedAt > this.now() / 1000 + this.config.clockToleranceSeconds
    ) {
      throw new SignInFailure(
        'invalid',
        400,
        'the ID token was issued in the future: check the clocks (MONGROVE_OIDC_CLOCK_TOLERANCE)'
      )
    }
    const sub = idClaims['sub']
    if (typeof sub !== 'string' || sub === '' || sub.length > MAX_SUB_LENGTH) {
      throw new SignInFailure('invalid', 400, `the "sub" claim is missing or too long`)
    }

    const userinfo = await this.userinfo(configuration, idClaims, tokens.access_token, sub)

    // Profile: UserInfo wins over the ID token (it is the provider's current view).
    const profile = (name: string, max: number): string | undefined =>
      stringClaim(userinfo, name, max) ?? stringClaim(idClaims, name, max)
    const name =
      profile('name', MAX_NAME_LENGTH) ??
      profile('preferred_username', MAX_NAME_LENGTH) ??
      profile('email', MAX_NAME_LENGTH) ??
      sub
    const identity: AuthIdentity = { sub, name }
    const email = profile('email', MAX_EMAIL_LENGTH)
    if (email !== undefined) identity.email = email

    const { groups, report } = extractGroups(
      { idToken: idClaims, ...(userinfo ? { userinfo } : {}) },
      this.config.groups
    )
    this.reportGroups(sub, idClaims, userinfo, report)
    if (groups.length > 0) identity.groups = groups
    return { identity, next: transaction.next, idToken }
  }

  /**
   * The UserInfo response, when the provider has the endpoint and Mongrove needs it: the
   * groups are read from it (`MONGROVE_OIDC_GROUPS_SOURCE` `userinfo` or `both`), or the ID
   * token lacks the name or email. A failure fails the sign-in: silently signing in without
   * the groups would change the user's access.
   */
  private async userinfo(
    configuration: client.Configuration,
    idClaims: Claims,
    accessToken: string,
    sub: string
  ): Promise<Claims | undefined> {
    if (configuration.serverMetadata().userinfo_endpoint === undefined) return undefined
    const needed =
      this.config.groups.source !== 'id_token' ||
      (idClaims['name'] === undefined && idClaims['preferred_username'] === undefined) ||
      idClaims['email'] === undefined
    if (!needed) return undefined
    try {
      return await client.fetchUserInfo(configuration, accessToken, sub)
    } catch (error) {
      throw new SignInFailure('invalid', 502, `UserInfo: ${errorSummary(error)}`)
    }
  }

  /** Server-log warnings about the groups claim: counts and hints, never the values. */
  private reportGroups(
    sub: string,
    idClaims: Claims,
    userinfo: Claims | undefined,
    report: ReturnType<typeof extractGroups>['report']
  ): void {
    const claim = this.config.groups.claim
    const overage = [idClaims, userinfo].some((claims) => {
      const names = claims?.['_claim_names']
      return typeof names === 'object' && names !== null && claim in names
    })
    if (overage) {
      this.log(
        `[auth] the groups claim of ${sub} was replaced by an overage reference ` +
          '(_claim_names): no groups are read. Configure the provider to send only the ' +
          'groups assigned to the application.'
      )
    }
    if (report.ignoredTypes > 0) {
      this.log(
        `[auth] groups claim "${claim}" of ${sub}: ${report.ignoredTypes} value(s) of an ` +
          'unsupported type ignored (see MONGROVE_OIDC_GROUPS_FIELD)'
      )
    }
    if (report.tooLong > 0 || report.overLimit > 0) {
      this.log(
        `[auth] groups claim "${claim}" of ${sub}: ${report.tooLong} value(s) too long and ` +
          `${report.overLimit} over the limit of values dropped`
      )
    }
  }

  async signOutTarget({ idToken }: SignOutRequest): Promise<string> {
    if (this.config.logout === 'local') return OIDC_SIGNED_OUT_PATH
    let configuration: client.Configuration
    try {
      configuration = await this.discover()
    } catch {
      return OIDC_SIGNED_OUT_PATH
    }
    if (configuration.serverMetadata().end_session_endpoint === undefined) {
      return OIDC_SIGNED_OUT_PATH
    }
    const params: Record<string, string> = {
      client_id: this.config.clientId,
      post_logout_redirect_uri: this.config.postLogoutRedirectUri
    }
    if (idToken !== undefined) params['id_token_hint'] = idToken
    return client.buildEndSessionUrl(configuration, params).href
  }

  refuse(response: ServerResponse, language: LanguageCode): void {
    this.sendError(response, language, 'badOrigin', 403, '/')
  }

  /** Number of pending sign-ins (tests). */
  get pendingCount(): number {
    return this.transactions.size
  }

  private sweep(): void {
    const at = this.now()
    for (const [state, transaction] of this.transactions) {
      if (at - transaction.createdAt > OIDC_TRANSACTION_TTL_MS) this.transactions.delete(state)
    }
  }

  private get cookieName(): string {
    return this.cookieSecure ? SECURE_OIDC_TRANSACTION_COOKIE : OIDC_TRANSACTION_COOKIE
  }

  private bindingCookie(value: string, maxAgeSeconds: number): string {
    const parts = [
      `${this.cookieName}=${value}`,
      'Path=/auth',
      'HttpOnly',
      // Lax: the provider sends the browser back with a top-level GET.
      'SameSite=Lax',
      `Max-Age=${maxAgeSeconds}`
    ]
    if (this.cookieSecure) parts.push('Secure')
    return parts.join('; ')
  }

  private sendError(
    response: ServerResponse,
    language: LanguageCode,
    error: OidcSignInError,
    status: number,
    next: string
  ): void {
    const retry =
      next === '/'
        ? SERVER_HTTP.login
        : `${SERVER_HTTP.login}?${RETURN_TO_PARAM}=${encodeURIComponent(next)}`
    sendAuthPage(response, status, {
      language,
      titleKey: 'oidc.errorTitle',
      messageKey: `oidc.error.${error}`,
      isError: true,
      action: { href: retry, labelKey: 'oidc.tryAgain' }
    })
  }
}
