/**
 * The built-in authorization server over real HTTP: metadata, dynamic client registration
 * and the authorization code + PKCE flow, driven like a browser (cookies, Origin) and an
 * MCP client (form posts to the token endpoint).
 */
import { randomBytes } from 'node:crypto'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startHttpServer, type RunningServer } from '../../http/server'
import { connectionConfig, createTestApp, type TestApp } from '../../test-support'
import { s256 } from './tokens'

const ORIGIN = 'http://localhost:8080'
const RESOURCE = `${ORIGIN}/mcp`
const CALLBACK = 'http://127.0.0.1:33418/callback'

interface Response {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

let test: TestApp
let server: RunningServer

beforeEach(async () => {
  test = await createTestApp({ mcp: true })
  server = await startHttpServer(test.app, 0, { log: () => undefined })
})

afterEach(async () => {
  await server.close()
  await test.cleanup()
})

function send(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string } = {}
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: server.port, method, path, headers: options.headers ?? {} },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
      }
    )
    req.on('error', reject)
    req.end(options.body)
  })
}

const json = (res: Response): Record<string, unknown> =>
  JSON.parse(res.body) as Record<string, unknown>

function postForm(
  path: string,
  form: Record<string, string>,
  headers: Record<string, string> = {}
): Promise<Response> {
  return send('POST', path, {
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString()
  })
}

async function register(
  redirectUris: unknown = [CALLBACK],
  name = 'Test client'
): Promise<Response> {
  return send('POST', '/oauth/register', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: redirectUris })
  })
}

async function registerClient(): Promise<string> {
  const res = await register()
  expect(res.status).toBe(201)
  return json(res)['client_id'] as string
}

/** Signs in with the mock form; `returnTo` as the login page passes it. */
async function signIn(
  sub: string,
  returnTo?: string
): Promise<{ cookie: string; location: string }> {
  const path =
    returnTo === undefined ? '/auth/login' : `/auth/login?returnTo=${encodeURIComponent(returnTo)}`
  const res = await postForm(path, { sub }, { origin: ORIGIN })
  expect(res.status).toBe(303)
  const cookie = (res.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? ''
  return { cookie, location: String(res.headers.location) }
}

interface Pkce {
  verifier: string
  challenge: string
}

function pkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: s256(verifier) }
}

function authorizePath(
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {}
): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'state-123',
    resource: RESOURCE,
    scope: 'mcp',
    ...extra
  })
  return `/oauth/authorize?${query.toString()}`
}

function requestIdOf(page: string): string {
  const match = /name="request" value="([^"]+)"/.exec(page)
  if (!match?.[1]) throw new Error('no consent form')
  return match[1]
}

/** Runs the browser part: sign-in redirect, consent, allow. Returns the redirect URL. */
async function authorize(
  clientId: string,
  challenge: string,
  sub = 'bob',
  decision: 'allow' | 'deny' = 'allow'
): Promise<{ url: URL; cookie: string }> {
  const path = authorizePath(clientId, challenge)
  const first = await send('GET', path)
  expect(first.status).toBe(302)
  const login = new URL(String(first.headers.location), ORIGIN)
  expect(login.pathname).toBe('/auth/login')
  const returnTo = login.searchParams.get('returnTo') ?? ''
  expect(returnTo).toBe(path)

  const { cookie, location } = await signIn(sub, returnTo)
  expect(location).toBe(path)
  const consent = await send('GET', location, {
    headers: { cookie, referer: `${ORIGIN}${login.pathname}${login.search}` }
  })
  expect(consent.status).toBe(200)
  expect(consent.headers['content-security-policy']).toContain(
    "form-action 'self' http://127.0.0.1:33418"
  )
  const answer = await postForm(
    '/oauth/authorize',
    { request: requestIdOf(consent.body), decision },
    { cookie, origin: ORIGIN }
  )
  expect(answer.status).toBe(303)
  return { url: new URL(String(answer.headers.location)), cookie }
}

async function tokenRequest(form: Record<string, string>): Promise<Response> {
  return postForm('/oauth/token', form)
}

async function fullFlow(sub = 'bob'): Promise<{
  clientId: string
  accessToken: string
  refreshToken: string
  cookie: string
}> {
  const clientId = await registerClient()
  const { verifier, challenge } = pkce()
  const { url, cookie } = await authorize(clientId, challenge, sub)
  const code = url.searchParams.get('code') ?? ''
  const res = await tokenRequest({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
    resource: RESOURCE
  })
  expect(res.status).toBe(200)
  const body = json(res)
  return {
    clientId,
    accessToken: body['access_token'] as string,
    refreshToken: body['refresh_token'] as string,
    cookie
  }
}

describe('metadata', () => {
  it('publishes the protected resource metadata (RFC 9728)', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp'
    ]) {
      const res = await send('GET', path)
      expect(res.status).toBe(200)
      expect(res.headers['access-control-allow-origin']).toBe('*')
      expect(json(res)).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [ORIGIN],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp']
      })
    }
  })

  it('publishes the authorization server metadata (RFC 8414)', async () => {
    const res = await send('GET', '/.well-known/oauth-authorization-server')
    expect(res.status).toBe(200)
    expect(json(res)).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none']
    })
    const preflight = await send('OPTIONS', '/oauth/token', {
      headers: { origin: 'https://client.example', 'access-control-request-method': 'POST' }
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('*')
  })

  it('answers 404 everywhere while MCP is off', async () => {
    await test.app.mcpSwitch.set(false)
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-authorization-server',
      '/oauth/authorize'
    ]) {
      expect((await send('GET', path)).status).toBe(404)
    }
    expect((await register()).status).toBe(404)
    expect((await tokenRequest({ grant_type: 'refresh_token' })).status).toBe(404)
  })
})

describe('dynamic client registration', () => {
  it('registers public clients', async () => {
    const res = await register([CALLBACK, 'https://claude.ai/api/mcp/auth_callback'], '  Claude  ')
    expect(res.status).toBe(201)
    const body = json(res)
    expect(body['client_id']).toMatch(/^mgv_client_/)
    expect(body).toMatchObject({
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
      redirect_uris: [CALLBACK, 'https://claude.ai/api/mcp/auth_callback']
    })
    expect(body['client_secret']).toBeUndefined()
    const unnamed = json(await register([CALLBACK], ''))
    expect(unnamed['client_name']).toBe('MCP client')
  })

  it('refuses unsafe or missing redirect URIs and confidential clients', async () => {
    for (const uris of [
      [],
      null,
      ['http://example.com/cb'],
      ['javascript:alert(1)'],
      ['https://app.example/cb#x'],
      Array.from({ length: 11 }, (_, i) => `https://app.example/${i}`)
    ]) {
      const res = await register(uris)
      expect(res.status).toBe(400)
      expect(json(res)['error']).toBe('invalid_redirect_uri')
    }
    const confidential = await send('POST', '/oauth/register', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [CALLBACK],
        token_endpoint_auth_method: 'client_secret_basic'
      })
    })
    expect(json(confidential)['error']).toBe('invalid_client_metadata')
    const notJson = await send('POST', '/oauth/register', {
      headers: { 'content-type': 'application/json' },
      body: '{'
    })
    expect(notJson.status).toBe(400)
  })
})

describe('authorization code flow with PKCE', () => {
  it('signs in, asks for consent, issues audience-bound tokens', async () => {
    await test.app.connections.store.save(
      connectionConfig('c1', 27017, {
        name: 'Orders',
        mcp: { level: 'readwrite', databases: { mode: 'all', names: [] }, confirmWrites: true }
      })
    )
    await test.app.connections.store.save(connectionConfig('c2', 27017, { name: 'Hidden one' }))
    await test.app.access.recordSignIn({ sub: 'bob', name: 'Bob' })
    await test.app.access.setAssignment('bob', 'c1', 'read')
    await test.app.access.setAssignment('bob', 'c2', 'readwrite')

    const clientId = await registerClient()
    const { verifier, challenge } = pkce()
    const path = authorizePath(clientId, challenge)
    const first = await send('GET', path)
    const returnTo = new URL(String(first.headers.location), ORIGIN).searchParams.get('returnTo')
    const { cookie } = await signIn('bob', returnTo ?? '')
    const consent = await send('GET', path, { headers: { cookie } })
    expect(consent.body).toContain('Allow Test client to use Mongrove?')
    expect(consent.body).toContain('Orders')
    expect(consent.body).not.toContain('Hidden one')
    expect(consent.body).toContain('127.0.0.1:33418')
    expect(consent.body).not.toContain('<script')

    const answer = await postForm(
      '/oauth/authorize',
      { request: requestIdOf(consent.body), decision: 'allow' },
      { cookie, origin: ORIGIN }
    )
    const url = new URL(String(answer.headers.location))
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK)
    expect(url.searchParams.get('state')).toBe('state-123')
    expect(url.searchParams.get('iss')).toBe(ORIGIN)

    const res = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: url.searchParams.get('code') ?? '',
      redirect_uri: CALLBACK,
      code_verifier: verifier
    })
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    const body = json(res)
    expect(body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'mcp' })
    const bearer = test.app.credentials.authenticate(body['access_token'] as string, RESOURCE)
    expect(bearer).toMatchObject({ kind: 'oauth', sub: 'bob', clientName: 'Test client', clientId })
    expect(
      test.app.credentials.authenticate(body['access_token'] as string, 'https://other/mcp')
    ).toBeNull()
    expect(test.app.credentials.listGrants('bob')).toHaveLength(1)

    // The grant exists: the next authorization skips the consent page.
    const again = await send('GET', authorizePath(clientId, pkce().challenge), {
      headers: { cookie }
    })
    expect(again.status).toBe(302)
    expect(new URL(String(again.headers.location)).searchParams.get('code')).toBeTruthy()
  })

  it('refuses a wrong code_verifier, and the code is then spent', async () => {
    const clientId = await registerClient()
    const { verifier, challenge } = pkce()
    const { url } = await authorize(clientId, challenge)
    const code = url.searchParams.get('code') ?? ''
    const wrong = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: CALLBACK,
      code_verifier: pkce().verifier
    })
    expect(wrong.status).toBe(400)
    expect(json(wrong)['error']).toBe('invalid_grant')
    const retry = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: CALLBACK,
      code_verifier: verifier
    })
    expect(json(retry)['error']).toBe('invalid_grant')
  })

  it('refuses a wrong redirect_uri', async () => {
    const clientId = await registerClient()
    const { cookie } = await signIn('bob')
    // Not registered: an error page, never a redirect to it.
    const page = await send(
      'GET',
      authorizePath(clientId, pkce().challenge, { redirect_uri: 'https://evil.example/cb' }),
      { headers: { cookie } }
    )
    expect(page.status).toBe(400)
    expect(page.headers.location).toBeUndefined()
    // Loopback: another port is fine (RFC 8252).
    const otherPort = await send(
      'GET',
      authorizePath(clientId, pkce().challenge, {
        redirect_uri: 'http://127.0.0.1:40000/callback'
      }),
      { headers: { cookie } }
    )
    expect(otherPort.status).toBe(200)

    const { verifier, challenge } = pkce()
    const { url } = await authorize(clientId, challenge)
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: url.searchParams.get('code') ?? '',
      redirect_uri: 'http://127.0.0.1:33418/other',
      code_verifier: verifier
    })
    expect(json(res)['error']).toBe('invalid_grant')
  })

  it('refuses another resource (RFC 8707) at authorize and at the token endpoint', async () => {
    const clientId = await registerClient()
    const { cookie } = await signIn('bob')
    const res = await send(
      'GET',
      authorizePath(clientId, pkce().challenge, { resource: 'https://other.example/mcp' }),
      { headers: { cookie } }
    )
    expect(res.status).toBe(302)
    const url = new URL(String(res.headers.location))
    expect(url.searchParams.get('error')).toBe('invalid_target')
    expect(url.searchParams.get('state')).toBe('state-123')

    const { verifier, challenge } = pkce()
    const flow = await authorize(clientId, challenge)
    const token = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: flow.url.searchParams.get('code') ?? '',
      redirect_uri: CALLBACK,
      code_verifier: verifier,
      resource: 'https://other.example/mcp'
    })
    expect(json(token)['error']).toBe('invalid_target')
  })

  it('requires PKCE with S256', async () => {
    const clientId = await registerClient()
    const { cookie } = await signIn('bob')
    for (const extra of <Record<string, string>[]>[
      { code_challenge_method: 'plain' },
      { code_challenge: 'short' }
    ]) {
      const res = await send('GET', authorizePath(clientId, pkce().challenge, extra), {
        headers: { cookie }
      })
      expect(new URL(String(res.headers.location)).searchParams.get('error')).toBe(
        'invalid_request'
      )
    }
  })

  it('sends access_denied when the user denies', async () => {
    const clientId = await registerClient()
    const { url } = await authorize(clientId, pkce().challenge, 'bob', 'deny')
    expect(url.searchParams.get('error')).toBe('access_denied')
    expect(url.searchParams.get('code')).toBeNull()
    expect(test.app.credentials.listGrants('bob')).toEqual([])
  })

  it('refuses a consent from another origin or another session', async () => {
    const clientId = await registerClient()
    const { cookie } = await signIn('bob')
    const consent = await send('GET', authorizePath(clientId, pkce().challenge), {
      headers: { cookie }
    })
    const request = requestIdOf(consent.body)
    const foreign = await postForm(
      '/oauth/authorize',
      { request, decision: 'allow' },
      { cookie, origin: 'https://evil.example' }
    )
    expect(foreign.status).toBe(403)
    const carol = await signIn('carol')
    const stolen = await postForm(
      '/oauth/authorize',
      { request, decision: 'allow' },
      { cookie: carol.cookie, origin: ORIGIN }
    )
    expect(stolen.status).toBe(400)
    expect(stolen.headers.location).toBeUndefined()
  })

  it('shows the consent page in Italian', async () => {
    const clientId = await registerClient()
    const { cookie } = await signIn('bob')
    const consent = await send('GET', authorizePath(clientId, pkce().challenge), {
      headers: { cookie, 'accept-language': 'it-IT,it;q=0.9' }
    })
    expect(consent.body).toContain('<html lang="it">')
    expect(consent.body).toContain('Consentire a Test client di usare Mongrove?')
    expect(consent.body).toContain('Consenti')
    expect(consent.body).toContain('Nessuna connessione')
  })
})

describe('refresh and revocation', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const { clientId, accessToken, refreshToken } = await fullFlow()
    const first = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken
    })
    expect(first.status).toBe(200)
    const rotated = json(first)
    expect(rotated['refresh_token']).not.toBe(refreshToken)
    const newAccess = rotated['access_token'] as string
    expect(test.app.credentials.authenticate(newAccess, RESOURCE)?.sub).toBe('bob')
    // The old access token is still valid until it expires.
    expect(test.app.credentials.authenticate(accessToken, RESOURCE)?.sub).toBe('bob')

    const reuse = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken
    })
    expect(json(reuse)['error']).toBe('invalid_grant')
    expect(test.app.credentials.authenticate(newAccess, RESOURCE)).toBeNull()
    expect(test.app.credentials.authenticate(accessToken, RESOURCE)).toBeNull()
    const latest = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: rotated['refresh_token'] as string
    })
    expect(json(latest)['error']).toBe('invalid_grant')
    expect(test.app.credentials.listGrants('bob')).toEqual([])
  })

  it('refuses a refresh token presented by another client', async () => {
    const { refreshToken } = await fullFlow()
    const otherClient = await registerClient()
    const res = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: otherClient,
      refresh_token: refreshToken
    })
    expect(json(res)['error']).toBe('invalid_grant')
  })

  it('revokes tokens at /oauth/revoke (RFC 7009)', async () => {
    const { clientId, accessToken, refreshToken } = await fullFlow()
    const revoked = await postForm('/oauth/revoke', { token: accessToken })
    expect(revoked.status).toBe(200)
    expect(test.app.credentials.authenticate(accessToken, RESOURCE)).toBeNull()
    // Unknown tokens: still 200.
    expect((await postForm('/oauth/revoke', { token: 'nothing' })).status).toBe(200)
    await postForm('/oauth/revoke', { token: refreshToken })
    const res = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken
    })
    expect(json(res)['error']).toBe('invalid_grant')
  })

  it('kills every token when the user revokes the client', async () => {
    const { clientId, accessToken, refreshToken } = await fullFlow()
    const [grant] = test.app.credentials.listGrants('bob')
    await test.app.credentials.revokeGrant(grant?.id ?? '', 'bob')
    expect(test.app.credentials.authenticate(accessToken, RESOURCE)).toBeNull()
    const res = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken
    })
    expect(json(res)['error']).toBe('invalid_grant')
  })

  it('answers RFC 6749 errors for bad token requests', async () => {
    expect(json(await tokenRequest({ grant_type: 'password' }))['error']).toBe(
      'unsupported_grant_type'
    )
    expect(json(await tokenRequest({}))['error']).toBe('invalid_request')
    const unknown = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: 'nope',
      code: 'x',
      redirect_uri: CALLBACK,
      code_verifier: pkce().verifier
    })
    expect(unknown.status).toBe(401)
    expect(json(unknown)['error']).toBe('invalid_client')
    const json415 = await send('POST', '/oauth/token', {
      headers: { 'content-type': 'application/json' },
      body: '{}'
    })
    expect(json(json415)['error']).toBe('invalid_request')
  })
})

describe('hardening', () => {
  it('asks for consent again when the redirect URI changes (another loopback port)', async () => {
    const clientId = await registerClient()
    const { cookie } = await authorize(clientId, pkce().challenge)
    const otherPort = authorizePath(clientId, pkce().challenge, {
      redirect_uri: 'http://127.0.0.1:40001/callback'
    })
    const asked = await send('GET', otherPort, { headers: { cookie } })
    expect(asked.status).toBe(200)
    expect(asked.body).toContain('name="request"')
    // Once allowed there, that port is the one remembered.
    const answer = await postForm(
      '/oauth/authorize',
      { request: requestIdOf(asked.body), decision: 'allow' },
      { cookie, origin: ORIGIN }
    )
    expect(new URL(String(answer.headers.location)).port).toBe('40001')
    const silent = await send('GET', otherPort, { headers: { cookie } })
    expect(silent.status).toBe(302)
    const original = await send('GET', authorizePath(clientId, pkce().challenge), {
      headers: { cookie }
    })
    expect(original.status).toBe(200)
  })

  it('limits dynamic client registrations per address', async () => {
    for (let i = 0; i < 10; i++) expect((await register()).status).toBe(201)
    const refused = await register()
    expect(refused.status).toBe(429)
    expect(json(refused)['error']).toBe('temporarily_unavailable')
    expect(refused.headers['retry-after']).toBeDefined()
  })
})
