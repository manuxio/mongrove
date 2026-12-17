/**
 * The built-in OAuth 2.1 authorization server of server mode (features/mcp-server.md,
 * "Authentication"): users sign in through the configured provider (simulated, or OpenID
 * Connect), then consent here. Also the protected resource metadata of the
 * MCP endpoint:
 * - `GET /.well-known/oauth-protected-resource[/mcp]` (RFC 9728)
 * - `GET /.well-known/oauth-authorization-server` (RFC 8414)
 * - `POST /oauth/register` (RFC 7591, public clients)
 * - `GET|POST /oauth/authorize` (authorization code + PKCE S256, consent page)
 * - `POST /oauth/token` (`authorization_code`, `refresh_token` with rotation)
 * - `POST /oauth/revoke` (RFC 7009)
 * Every endpoint answers 404 while the admin's MCP switch is off.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { SERVER_HTTP } from '@shared/server-protocol'
import { languageFromAcceptLanguage } from '../../auth/language'
import { AttemptWindow, type AttemptLimiter } from '../../auth/local/rate-limit'
import type { SessionStore } from '../../auth/session-store'
import type { ServerConfig } from '../../config'
import {
  BodyTooLargeError,
  clientAddress,
  RETURN_TO_PARAM,
  isSameOrigin,
  readBody,
  safeNextPath,
  trustedProxiesOf
} from '../../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../../http/security-headers'
import { AUTHORIZE_PATH, sendConsentPage, sendOAuthErrorPage } from './consent-page'
import {
  OAuthError,
  sameResource,
  type AuthorizationParams,
  type McpCredentialStore
} from './credential-store'
import { MAX_REDIRECT_URI_LENGTH, isAllowedRedirectUri, matchesRedirectUri } from './redirect-uri'

export interface OAuthContext {
  config: ServerConfig
  sessions: SessionStore
  credentials: McpCredentialStore
  /** The admin switch: when off, every OAuth/metadata endpoint answers 404. */
  isEnabled(): boolean
  /** The signed-in user's MCP access, for the consent page. */
  accessSummary(sub: string): { name: string; level: 'read' | 'readwrite' }[]
  log(message: string): void
  /** Dynamic client registrations per client address (default: 10 per hour, in memory). */
  registrations?: AttemptLimiter
}

/** Dynamic client registrations one address may make per window. */
export const REGISTRATIONS_PER_ADDRESS = 10
export const REGISTRATION_WINDOW_MS = 60 * 60 * 1000
const defaultRegistrations = new WeakMap<OAuthContext, AttemptLimiter>()

function registrationLimiter(ctx: OAuthContext): AttemptLimiter {
  if (ctx.registrations) return ctx.registrations
  let limiter = defaultRegistrations.get(ctx)
  if (!limiter) {
    limiter = new AttemptWindow(REGISTRATIONS_PER_ADDRESS, REGISTRATION_WINDOW_MS)
    defaultRegistrations.set(ctx, limiter)
  }
  return limiter
}

export const MCP_PATH = '/mcp'
export const OAUTH_PATHS = {
  protectedResource: '/.well-known/oauth-protected-resource',
  authorizationServer: '/.well-known/oauth-authorization-server',
  register: '/oauth/register',
  authorize: AUTHORIZE_PATH,
  token: '/oauth/token',
  revoke: '/oauth/revoke'
} as const

export const OAUTH_SCOPE = 'mcp'
const DEFAULT_CLIENT_NAME = 'MCP client'
const MAX_CLIENT_NAME = 100
const MAX_REDIRECT_URIS = 10
const MAX_JSON_BYTES = 16 * 1024
const MAX_FORM_BYTES = 16 * 1024
const MAX_STATE_LENGTH = 1024
const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/

/** The MCP endpoint, i.e. the resource OAuth tokens are bound to (RFC 8707). */
export function mcpResourceUrl(config: Pick<ServerConfig, 'publicUrl'>): string {
  return `${config.publicUrl}${MCP_PATH}`
}

/** Where the protected resource metadata of the MCP endpoint is published (RFC 9728). */
export function protectedResourceMetadataUrl(config: Pick<ServerConfig, 'publicUrl'>): string {
  return `${config.publicUrl}${OAUTH_PATHS.protectedResource}${MCP_PATH}`
}

function protectedResourceMetadata(config: ServerConfig): Record<string, unknown> {
  return {
    resource: mcpResourceUrl(config),
    authorization_servers: [config.publicUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: [OAUTH_SCOPE],
    resource_name: 'Mongrove'
  }
}

function authorizationServerMetadata(config: ServerConfig): Record<string, unknown> {
  const base = config.publicUrl
  return {
    issuer: base,
    authorization_endpoint: `${base}${OAUTH_PATHS.authorize}`,
    token_endpoint: `${base}${OAUTH_PATHS.token}`,
    registration_endpoint: `${base}${OAUTH_PATHS.register}`,
    revocation_endpoint: `${base}${OAUTH_PATHS.revoke}`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [OAUTH_SCOPE]
  }
}

function setCors(response: ServerResponse): void {
  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  response.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, MCP-Protocol-Version'
  )
  response.setHeader('Access-Control-Max-Age', '600')
}

function sendJson(response: ServerResponse, status: number, body: unknown, cors = true): void {
  setSecurityHeaders(response, PAGE_CSP)
  // Metadata and token endpoints are read by clients on other origins.
  response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  if (cors) setCors(response)
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Pragma', 'no-cache')
  response.end(JSON.stringify(body))
}

function sendOAuthError(response: ServerResponse, error: OAuthError): void {
  sendJson(response, error.status, { error: error.error, error_description: error.description })
}

function sendStatus(response: ServerResponse, status: number, text: string): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(text)
}

function redirect(response: ServerResponse, location: string, status = 302): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Location', location)
  response.setHeader('Cache-Control', 'no-store')
  response.end()
}

/** The redirect URI with `params` added (the client's own query is kept). */
function clientRedirect(redirectUri: string, params: Record<string, string | null>): string {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== null) url.searchParams.set(key, value)
  }
  return url.toString()
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const type = String(request.headers['content-type'] ?? '').toLowerCase()
  if (!type.startsWith('application/x-www-form-urlencoded')) {
    throw new OAuthError('invalid_request', 'Expected application/x-www-form-urlencoded')
  }
  try {
    return new URLSearchParams(await readBody(request, MAX_FORM_BYTES))
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      throw new OAuthError('invalid_request', 'Request too large', 413)
    }
    throw error
  }
}

/** A single-valued parameter (repeated parameters are invalid, RFC 6749 §3.1). */
function single(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name)
  if (values.length > 1) throw new OAuthError('invalid_request', `${name} is repeated`)
  const value = values[0]
  return value === undefined || value === '' ? undefined : value
}

function required(params: URLSearchParams, name: string): string {
  const value = single(params, name)
  if (value === undefined) throw new OAuthError('invalid_request', `${name} is required`)
  return value
}

// ---------------------------------------------------------------------------------------

async function handleRegister(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  const address = clientAddress(request, trustedProxiesOf(ctx.config))
  if (!(await registrationLimiter(ctx).take(address, Date.now()))) {
    response.setHeader('Retry-After', String(Math.ceil(REGISTRATION_WINDOW_MS / 1000)))
    return sendJson(response, 429, {
      error: 'temporarily_unavailable',
      error_description: 'Too many client registrations from this address; try again later'
    })
  }
  const type = String(request.headers['content-type'] ?? '').toLowerCase()
  if (!type.startsWith('application/json')) {
    return sendJson(response, 400, {
      error: 'invalid_client_metadata',
      error_description: 'Expected application/json'
    })
  }
  let body: unknown
  try {
    body = JSON.parse(await readBody(request, MAX_JSON_BYTES))
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return sendJson(response, 413, {
        error: 'invalid_client_metadata',
        error_description: 'Request too large'
      })
    }
    return sendJson(response, 400, {
      error: 'invalid_client_metadata',
      error_description: 'Invalid JSON'
    })
  }
  const metadata = (typeof body === 'object' && body !== null ? body : {}) as Record<
    string,
    unknown
  >
  const uris = metadata['redirect_uris']
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECT_URIS ||
    !uris.every((uri) => typeof uri === 'string' && isAllowedRedirectUri(uri))
  ) {
    return sendJson(response, 400, {
      error: 'invalid_redirect_uri',
      error_description:
        'redirect_uris must list 1 to 10 URIs: https, http on localhost / 127.0.0.1 / [::1], ' +
        'or a private-use scheme such as com.example.app:/callback; no fragments'
    })
  }
  const method = metadata['token_endpoint_auth_method']
  if (method !== undefined && method !== 'none') {
    return sendJson(response, 400, {
      error: 'invalid_client_metadata',
      error_description: 'Only public clients are supported: token_endpoint_auth_method "none"'
    })
  }
  const grantTypes = metadata['grant_types']
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) ||
      !grantTypes.every((g) => g === 'authorization_code' || g === 'refresh_token'))
  ) {
    return sendJson(response, 400, {
      error: 'invalid_client_metadata',
      error_description: 'grant_types may only be authorization_code and refresh_token'
    })
  }
  const responseTypes = metadata['response_types']
  if (
    responseTypes !== undefined &&
    (!Array.isArray(responseTypes) || !responseTypes.every((r) => r === 'code'))
  ) {
    return sendJson(response, 400, {
      error: 'invalid_client_metadata',
      error_description: 'response_types may only be code'
    })
  }
  const rawName = metadata['client_name']
  const trimmed = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : ''
  const clientName = trimmed === '' ? DEFAULT_CLIENT_NAME : trimmed.slice(0, MAX_CLIENT_NAME)
  let client
  try {
    client = await ctx.credentials.registerClient(clientName, uris as string[])
  } catch (error) {
    if (error instanceof OAuthError) return sendOAuthError(response, error)
    throw error
  }
  ctx.log(`[oauth] registered client ${client.clientId}`)
  sendJson(response, 201, {
    client_id: client.clientId,
    client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
    client_name: client.clientName,
    redirect_uris: client.redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: OAUTH_SCOPE
  })
}

/**
 * Validates an authorization request. Problems with the client or its redirect URI are
 * shown as a page (`page`); later problems are sent back to the validated redirect URI.
 */
type AuthorizeCheck =
  | { page: 'invalidClient' | 'invalidRedirect' | 'invalidRequest' }
  | { redirectUri: string; state: string | null; error: string; description: string }
  | { params: AuthorizationParams; clientName: string }

function checkAuthorizeRequest(ctx: OAuthContext, query: URLSearchParams): AuthorizeCheck {
  let clientId: string | undefined
  let redirectUri: string | undefined
  let state: string | null = null
  try {
    clientId = single(query, 'client_id')
    redirectUri = single(query, 'redirect_uri')
    state = single(query, 'state') ?? null
  } catch {
    return { page: 'invalidRequest' }
  }
  const client = clientId === undefined ? undefined : ctx.credentials.getClient(clientId)
  if (!client) return { page: 'invalidClient' }
  if (
    redirectUri === undefined ||
    redirectUri.length > MAX_REDIRECT_URI_LENGTH ||
    !matchesRedirectUri(client.redirectUris, redirectUri)
  ) {
    return { page: 'invalidRedirect' }
  }
  const fail = (error: string, description: string): AuthorizeCheck => ({
    redirectUri,
    state,
    error,
    description
  })
  if (state !== null && state.length > MAX_STATE_LENGTH) {
    return fail('invalid_request', 'state is too long')
  }
  try {
    if (single(query, 'response_type') !== 'code') {
      return fail('unsupported_response_type', 'response_type must be code')
    }
    const challenge = single(query, 'code_challenge')
    const method = single(query, 'code_challenge_method')
    if (challenge === undefined || method !== 'S256' || !CODE_CHALLENGE.test(challenge)) {
      return fail('invalid_request', 'PKCE is required: code_challenge with method S256')
    }
    const resource = single(query, 'resource')
    const expected = mcpResourceUrl(ctx.config)
    if (resource !== undefined && !sameResource(resource, expected)) {
      return fail('invalid_target', `resource must be ${expected}`)
    }
    const scope = single(query, 'scope')
    if (scope !== undefined && !scope.split(' ').every((s) => s === '' || s === OAUTH_SCOPE)) {
      return fail('invalid_scope', `The only scope is "${OAUTH_SCOPE}"`)
    }
    return {
      clientName: client.clientName,
      params: {
        clientId: client.clientId,
        redirectUri,
        codeChallenge: challenge,
        resource: expected,
        state,
        scope: OAUTH_SCOPE
      }
    }
  } catch {
    return fail('invalid_request', 'A parameter is repeated')
  }
}

function hostOf(uri: string): string {
  try {
    const url = new URL(uri)
    return url.host === '' ? url.protocol.replace(/:$/, '') : url.host
  } catch {
    return uri
  }
}

function cameFromSignIn(request: IncomingMessage): boolean {
  const referer = request.headers.referer
  if (typeof referer !== 'string') return false
  try {
    return new URL(referer).pathname === SERVER_HTTP.login
  } catch {
    return false
  }
}

async function redirectWithCode(
  ctx: OAuthContext,
  response: ServerResponse,
  sub: string,
  params: AuthorizationParams
): Promise<void> {
  const code = await ctx.credentials.issueCode(sub, params)
  redirect(
    response,
    clientRedirect(params.redirectUri, { code, state: params.state, iss: ctx.config.publicUrl })
  )
}

async function handleAuthorizeGet(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<void> {
  const language = languageFromAcceptLanguage(request.headers['accept-language'])
  const check = checkAuthorizeRequest(ctx, url.searchParams)
  if ('page' in check) return sendOAuthErrorPage(response, 400, language, check.page)
  if ('error' in check) {
    return redirect(
      response,
      clientRedirect(check.redirectUri, {
        error: check.error,
        error_description: check.description,
        state: check.state,
        iss: ctx.config.publicUrl
      })
    )
  }
  const session = await ctx.sessions.touch(ctx.sessions.idOf(request))
  if (!session) {
    const target = safeNextPath(`${url.pathname}${url.search}`, ctx.config.publicOrigin)
    if (target === '/') return sendOAuthErrorPage(response, 400, language, 'invalidRequest')
    return redirect(
      response,
      `${SERVER_HTTP.login}?${RETURN_TO_PARAM}=${encodeURIComponent(target)}`
    )
  }
  const sub = session.user.sub
  // Consent is asked once per user and client: a live grant skips it. Not right after the
  // sign-in form, though: browsers check the sign-in page's `form-action 'self'` against
  // the whole redirect chain, so the redirect to the client must come from the consent form.
  // After an OpenID Connect sign-in the browser comes from the identity provider's pages,
  // whose CSP we do not know: the session's flag asks for the consent form once.
  const afterOidcSignIn = session.consentAfterSignIn === true
  delete session.consentAfterSignIn
  // A code goes silently only to the redirect URI the grant already used: another one
  // (another loopback port may be another local program) asks again.
  if (
    ctx.credentials.findGrant(sub, check.params.clientId) &&
    ctx.credentials.grantUsedRedirect(sub, check.params.clientId, check.params.redirectUri) &&
    !cameFromSignIn(request) &&
    !afterOidcSignIn
  ) {
    return redirectWithCode(ctx, response, sub, check.params)
  }
  const requestId = ctx.credentials.createPendingAuthorization(session.id, check.params)
  sendConsentPage(response, {
    language,
    clientName: check.clientName,
    redirectHost: hostOf(check.params.redirectUri),
    redirectUri: check.params.redirectUri,
    user: { sub, name: session.user.name },
    access: ctx.accessSummary(sub),
    requestId
  })
}

async function handleAuthorizePost(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  const language = languageFromAcceptLanguage(request.headers['accept-language'])
  if (!isSameOrigin(request, ctx.config.allowedOrigins)) {
    return sendOAuthErrorPage(response, 403, language, 'badOrigin')
  }
  let form: URLSearchParams
  try {
    form = await readForm(request)
  } catch {
    return sendOAuthErrorPage(response, 400, language, 'invalidRequest')
  }
  const session = await ctx.sessions.touch(ctx.sessions.idOf(request))
  const requestId = form.get('request') ?? ''
  const params = session
    ? ctx.credentials.takePendingAuthorization(requestId, session.id)
    : undefined
  if (!session || !params) return sendOAuthErrorPage(response, 400, language, 'expired')
  // The client may have been evicted or the redirect URI changed meanwhile.
  const client = ctx.credentials.getClient(params.clientId)
  if (!client || !matchesRedirectUri(client.redirectUris, params.redirectUri)) {
    return sendOAuthErrorPage(response, 400, language, 'invalidClient')
  }
  if (form.get('decision') !== 'allow') {
    ctx.log(`[oauth] ${session.user.sub} denied client ${params.clientId}`)
    return redirect(
      response,
      clientRedirect(params.redirectUri, {
        error: 'access_denied',
        error_description: 'The user denied access',
        state: params.state,
        iss: ctx.config.publicUrl
      }),
      303
    )
  }
  ctx.log(`[oauth] ${session.user.sub} allowed client ${params.clientId}`)
  const code = await ctx.credentials.issueCode(session.user.sub, params)
  redirect(
    response,
    clientRedirect(params.redirectUri, { code, state: params.state, iss: ctx.config.publicUrl }),
    303
  )
}

async function handleToken(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  try {
    const form = await readForm(request)
    const grantType = required(form, 'grant_type')
    const resource = single(form, 'resource')
    if (resource !== undefined && !sameResource(resource, mcpResourceUrl(ctx.config))) {
      throw new OAuthError('invalid_target', `resource must be ${mcpResourceUrl(ctx.config)}`)
    }
    let tokens
    if (grantType === 'authorization_code') {
      const clientId = required(form, 'client_id')
      if (!ctx.credentials.getClient(clientId)) {
        throw new OAuthError('invalid_client', 'Unknown client', 401)
      }
      tokens = await ctx.credentials.exchangeCode({
        code: required(form, 'code'),
        clientId,
        redirectUri: required(form, 'redirect_uri'),
        codeVerifier: required(form, 'code_verifier'),
        ...(resource === undefined ? {} : { resource })
      })
    } else if (grantType === 'refresh_token') {
      const clientId = single(form, 'client_id')
      if (clientId !== undefined && !ctx.credentials.getClient(clientId)) {
        throw new OAuthError('invalid_client', 'Unknown client', 401)
      }
      tokens = await ctx.credentials.refresh({
        refreshToken: required(form, 'refresh_token'),
        ...(clientId === undefined ? {} : { clientId }),
        ...(resource === undefined ? {} : { resource })
      })
    } else {
      throw new OAuthError(
        'unsupported_grant_type',
        'grant_type must be authorization_code or refresh_token'
      )
    }
    sendJson(response, 200, {
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      scope: OAUTH_SCOPE
    })
  } catch (error) {
    if (error instanceof OAuthError) return sendOAuthError(response, error)
    throw error
  }
}

async function handleRevoke(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  let form: URLSearchParams
  try {
    form = await readForm(request)
  } catch (error) {
    if (error instanceof OAuthError) return sendOAuthError(response, error)
    throw error
  }
  const token = form.get('token')
  if (!token) {
    return sendOAuthError(response, new OAuthError('invalid_request', 'token is required'))
  }
  await ctx.credentials.revokeTokenValue(token)
  // RFC 7009 §2.2: 200 whether or not the token was valid.
  sendJson(response, 200, {})
}

const CORS_PATHS: ReadonlySet<string> = new Set([
  OAUTH_PATHS.protectedResource,
  `${OAUTH_PATHS.protectedResource}${MCP_PATH}`,
  OAUTH_PATHS.authorizationServer,
  OAUTH_PATHS.register,
  OAUTH_PATHS.token,
  OAUTH_PATHS.revoke
])

/** Handles the OAuth and metadata endpoints; resolves false for any other path. */
export async function handleOAuthRequest(
  ctx: OAuthContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<boolean> {
  const path = url.pathname
  const isOAuthPath = CORS_PATHS.has(path) || path === OAUTH_PATHS.authorize
  if (!isOAuthPath) return false
  if (!ctx.isEnabled()) {
    sendStatus(response, 404, 'Not Found')
    return true
  }
  // Several replicas: a client registered (or a token issued) on another one is known at once.
  await ctx.credentials.sync()
  const method = request.method ?? 'GET'
  if (method === 'OPTIONS' && CORS_PATHS.has(path)) {
    setSecurityHeaders(response, PAGE_CSP)
    setCors(response)
    response.statusCode = 204
    response.end()
    return true
  }
  const isRead = method === 'GET' || method === 'HEAD'
  switch (path) {
    case OAUTH_PATHS.protectedResource:
    case `${OAUTH_PATHS.protectedResource}${MCP_PATH}`:
      if (!isRead) sendStatus(response, 405, 'Method Not Allowed')
      else sendJson(response, 200, protectedResourceMetadata(ctx.config))
      return true
    case OAUTH_PATHS.authorizationServer:
      if (!isRead) sendStatus(response, 405, 'Method Not Allowed')
      else sendJson(response, 200, authorizationServerMetadata(ctx.config))
      return true
    case OAUTH_PATHS.register:
      if (method !== 'POST') sendStatus(response, 405, 'Method Not Allowed')
      else await handleRegister(ctx, request, response)
      return true
    case OAUTH_PATHS.authorize:
      if (isRead) await handleAuthorizeGet(ctx, request, response, url)
      else if (method === 'POST') await handleAuthorizePost(ctx, request, response)
      else sendStatus(response, 405, 'Method Not Allowed')
      return true
    case OAUTH_PATHS.token:
      if (method !== 'POST') sendStatus(response, 405, 'Method Not Allowed')
      else await handleToken(ctx, request, response)
      return true
    case OAUTH_PATHS.revoke:
      if (method !== 'POST') sendStatus(response, 405, 'Method Not Allowed')
      else await handleRevoke(ctx, request, response)
      return true
    default:
      return false
  }
}
