/**
 * A tiny OpenID Connect provider for tests and local trials of `MONGROVE_AUTH=oidc`: discovery,
 * JWKS, an authorization endpoint with a login page (or automatic approval), a token
 * endpoint checking PKCE and the client, signed RS256 ID tokens, UserInfo and end session.
 * Not imported by production code. Node built-ins only, and erasable TypeScript only, so
 * `node fake-oidc-provider.ts` style runners can load it without a build.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeOidcUser {
  sub: string
  name?: string
  email?: string
  /** Extra claims of the ID token (e.g. `groups`). */
  claims?: Record<string, unknown>
  /** Extra claims of the UserInfo response. */
  userinfo?: Record<string, unknown>
}

export interface FakeOidcOptions {
  port?: number
  clientId: string
  /** Without a secret the client is public (`none`). */
  clientSecret?: string
  users: FakeOidcUser[]
  /** Advertise and serve `end_session_endpoint` (default true). */
  endSession?: boolean
  /** Advertise and serve `userinfo_endpoint` (default true). */
  userinfo?: boolean
  idTokenLifetimeSeconds?: number
}

/** Changes applied to the next ID tokens, to test the validation. */
export interface FakeOidcTamper {
  nonce?: string
  audience?: string
  issuer?: string
  /** Seconds added to "now" for `iat` and `exp` (negative: in the past). */
  shiftSeconds?: number
  /** Sign with a key that is not in the JWKS. */
  foreignKey?: boolean
}

interface PendingCode {
  sub: string
  clientId: string
  redirectUri: string
  codeChallenge: string
  nonce: string | undefined
  scope: string
}

export interface FakeLogout {
  idTokenHint: string | undefined
  postLogoutRedirectUri: string | undefined
  clientId: string | undefined
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(body))
}

function redirect(response: ServerResponse, location: string): void {
  response.statusCode = 302
  response.setHeader('Location', location)
  response.end()
}

export class FakeOidcProvider {
  readonly options: FakeOidcOptions
  /** When set, `/authorize` signs this user in at once instead of showing the login page. */
  autoApprove: string | undefined
  /** When set, `/authorize` answers with this OAuth error instead (e.g. `access_denied`). */
  denyWith: string | undefined
  tamper: FakeOidcTamper = {}
  readonly logouts: FakeLogout[] = []
  /** Client authentication method seen by the token endpoint, per request. */
  readonly tokenAuthMethods: string[] = []
  private server: Server | undefined
  private port = 0
  private readonly privateKey: KeyObject
  private readonly foreignKey: KeyObject
  private readonly jwk: Record<string, unknown>
  private readonly kid = 'fake-key-1'
  private readonly codes = new Map<string, PendingCode>()
  private readonly accessTokens = new Map<string, string>()

  constructor(options: FakeOidcOptions) {
    this.options = options
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
    this.privateKey = pair.privateKey
    this.foreignKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    this.jwk = {
      ...pair.publicKey.export({ format: 'jwk' }),
      kid: this.kid,
      alg: 'RS256',
      use: 'sig'
    }
  }

  get issuer(): string {
    return `http://127.0.0.1:${this.port}`
  }

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) json(response, 500, { error: 'server_error' })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.options.port ?? 0, '127.0.0.1', () => resolve())
    })
    this.server = server
    this.port = (server.address() as AddressInfo).port
  }

  async close(): Promise<void> {
    const server = this.server
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  /** Signs an ID token for `user` (exposed for tests that need a token by hand). */
  idToken(user: FakeOidcUser, audience: string, nonce: string | undefined): string {
    const now = Math.floor(Date.now() / 1000) + (this.tamper.shiftSeconds ?? 0)
    const payload: Record<string, unknown> = {
      iss: this.tamper.issuer ?? this.issuer,
      sub: user.sub,
      aud: this.tamper.audience ?? audience,
      iat: now,
      exp: now + (this.options.idTokenLifetimeSeconds ?? 300),
      auth_time: now,
      ...(user.name === undefined ? {} : { name: user.name }),
      ...(user.email === undefined ? {} : { email: user.email }),
      ...user.claims
    }
    const effectiveNonce = this.tamper.nonce ?? nonce
    if (effectiveNonce !== undefined) payload['nonce'] = effectiveNonce
    const header = { alg: 'RS256', typ: 'JWT', kid: this.kid }
    const input = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`
    const key = this.tamper.foreignKey ? this.foreignKey : this.privateKey
    return `${input}.${base64url(sign('sha256', Buffer.from(input), key))}`
  }

  private metadata(): Record<string, unknown> {
    const base = this.issuer
    return {
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/jwks`,
      ...(this.options.userinfo === false ? {} : { userinfo_endpoint: `${base}/userinfo` }),
      ...(this.options.endSession === false ? {} : { end_session_endpoint: `${base}/logout` }),
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['openid', 'profile', 'email', 'groups'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
      authorization_response_iss_parameter_supported: true
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.issuer)
    switch (url.pathname) {
      case '/.well-known/openid-configuration':
        return json(response, 200, this.metadata())
      case '/jwks':
        return json(response, 200, { keys: [this.jwk] })
      case '/authorize':
        return this.authorize(request, response, url)
      case '/token':
        return this.token(request, response)
      case '/userinfo':
        return this.userinfoEndpoint(request, response)
      case '/logout':
        return this.logout(response, url)
      default:
        return json(response, 404, { error: 'not_found' })
    }
  }

  private async authorize(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL
  ): Promise<void> {
    const params =
      request.method === 'POST' ? new URLSearchParams(await readBody(request)) : url.searchParams
    const clientId = params.get('client_id')
    const redirectUri = params.get('redirect_uri')
    if (clientId !== this.options.clientId || !redirectUri) {
      return json(response, 400, { error: 'invalid_client' })
    }
    const state = params.get('state') ?? undefined
    const back = (values: Record<string, string>): void => {
      const target = new URL(redirectUri)
      for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value)
      if (state !== undefined) target.searchParams.set('state', state)
      target.searchParams.set('iss', this.issuer)
      redirect(response, target.href)
    }
    const challenge = params.get('code_challenge')
    if (
      params.get('response_type') !== 'code' ||
      params.get('code_challenge_method') !== 'S256' ||
      !challenge ||
      !(params.get('scope') ?? '').split(' ').includes('openid')
    ) {
      return back({ error: 'invalid_request' })
    }
    const decision = request.method === 'POST' ? params.get('decision') : undefined
    if (this.denyWith !== undefined || decision === 'deny') {
      return back({ error: this.denyWith ?? 'access_denied' })
    }
    const sub = request.method === 'POST' ? params.get('sub') : this.autoApprove
    if (!sub) return this.loginPage(response, params)
    if (!this.options.users.some((user) => user.sub === sub)) {
      return back({ error: 'access_denied' })
    }
    const code = randomBytes(24).toString('base64url')
    this.codes.set(code, {
      sub,
      clientId,
      redirectUri,
      codeChallenge: challenge,
      nonce: params.get('nonce') ?? undefined,
      scope: params.get('scope') ?? 'openid'
    })
    return back({ code })
  }

  private loginPage(response: ServerResponse, params: URLSearchParams): void {
    const hidden = [...params.entries()]
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
      .join('')
    const users = this.options.users
      .map(
        (user) => `<form method="post" action="/authorize">${hidden}
<input type="hidden" name="sub" value="${escapeHtml(user.sub)}">
<button type="submit" data-sub="${escapeHtml(user.sub)}">${escapeHtml(user.name ?? user.sub)}
<small>${escapeHtml(user.sub)}</small></button></form>`
      )
      .join('\n')
    response.statusCode = 200
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Fake identity provider</title>
<style>body{font:14px system-ui;background:#eef1f6;margin:0}main{max-width:380px;margin:60px auto;
background:#fff;border-radius:10px;padding:24px;box-shadow:0 2px 12px #0002}h1{font-size:18px}
button{display:block;width:100%;text-align:left;margin:8px 0;padding:10px;border:1px solid #c5ccd6;
border-radius:6px;background:#fff;cursor:pointer;font:inherit}small{display:block;color:#667}
.deny{border-color:#d99;color:#a33}</style></head><body><main>
<h1>Fake identity provider</h1><p>Choose an account to sign in to the application.</p>
${users}
<form method="post" action="/authorize">${hidden}<input type="hidden" name="decision" value="deny">
<button class="deny" type="submit">Cancel</button></form>
</main></body></html>`)
  }

  private clientAuthenticated(request: IncomingMessage, form: URLSearchParams): boolean {
    const header = request.headers.authorization
    let clientId: string | null = form.get('client_id')
    let secret: string | null = null
    let method = 'none'
    if (header?.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
      const index = decoded.indexOf(':')
      clientId = decodeURIComponent(decoded.slice(0, index))
      secret = decodeURIComponent(decoded.slice(index + 1))
      method = 'client_secret_basic'
    } else if (form.has('client_secret')) {
      secret = form.get('client_secret')
      method = 'client_secret_post'
    }
    this.tokenAuthMethods.push(method)
    if (clientId !== this.options.clientId) return false
    return this.options.clientSecret === undefined ? true : secret === this.options.clientSecret
  }

  private async token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'POST') return json(response, 405, { error: 'invalid_request' })
    const form = new URLSearchParams(await readBody(request))
    if (!this.clientAuthenticated(request, form)) {
      return json(response, 401, { error: 'invalid_client' })
    }
    if (form.get('grant_type') !== 'authorization_code') {
      return json(response, 400, { error: 'unsupported_grant_type' })
    }
    const code = form.get('code') ?? ''
    const pending = this.codes.get(code)
    this.codes.delete(code)
    if (!pending || pending.redirectUri !== form.get('redirect_uri')) {
      return json(response, 400, { error: 'invalid_grant' })
    }
    const verifier = form.get('code_verifier') ?? ''
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    if (challenge !== pending.codeChallenge) {
      return json(response, 400, { error: 'invalid_grant', error_description: 'PKCE' })
    }
    const user = this.options.users.find((u) => u.sub === pending.sub)
    if (!user) return json(response, 400, { error: 'invalid_grant' })
    const accessToken = randomBytes(24).toString('base64url')
    this.accessTokens.set(accessToken, user.sub)
    return json(response, 200, {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 300,
      scope: pending.scope,
      id_token: this.idToken(user, pending.clientId, pending.nonce)
    })
  }

  private userinfoEndpoint(request: IncomingMessage, response: ServerResponse): void {
    if (this.options.userinfo === false) return json(response, 404, { error: 'not_found' })
    const header = request.headers.authorization ?? ''
    const sub = header.startsWith('Bearer ') ? this.accessTokens.get(header.slice(7)) : undefined
    const user = this.options.users.find((u) => u.sub === sub)
    if (!user) {
      response.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"')
      return json(response, 401, { error: 'invalid_token' })
    }
    return json(response, 200, {
      sub: user.sub,
      ...(user.name === undefined ? {} : { name: user.name }),
      ...(user.email === undefined ? {} : { email: user.email }),
      ...user.userinfo
    })
  }

  private logout(response: ServerResponse, url: URL): void {
    const target = url.searchParams.get('post_logout_redirect_uri') ?? undefined
    this.logouts.push({
      idTokenHint: url.searchParams.get('id_token_hint') ?? undefined,
      postLogoutRedirectUri: target,
      clientId: url.searchParams.get('client_id') ?? undefined
    })
    if (target) return redirect(response, target)
    response.statusCode = 200
    response.setHeader('Content-Type', 'text/plain; charset=utf-8')
    response.end('Signed out')
  }
}
