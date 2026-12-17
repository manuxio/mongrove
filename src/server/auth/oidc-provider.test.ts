/**
 * OpenID Connect sign-in through the real HTTP server and a fake provider over real HTTP:
 * authorization code + PKCE, state and nonce, ID token validation, the groups claim
 * settings, logout and the MCP authorization flow with OIDC sign-in.
 */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import type { OidcConfig, ServerConfig } from '../config'
import { startHttpServer, type RunningServer } from '../http/server'
import { s256 } from '../mcp/auth/tokens'
import { createTestApp, type TestApp } from '../test-support'
import { FakeOidcProvider, type FakeOidcOptions } from './fake-oidc-provider'
import { DEFAULT_OIDC_GROUPS } from './oidc-groups'
import { MAX_OIDC_TRANSACTIONS_PER_ADDRESS, OidcAuthProvider } from './oidc-provider'

const ORIGIN = 'http://localhost:8080'

interface Page {
  status: number
  url: URL
  headers: Headers
  body: string
}

let idp: FakeOidcProvider | undefined
let test: TestApp | undefined
let server: RunningServer | undefined
let logs: string[] = []

afterEach(async () => {
  await server?.close()
  await test?.cleanup()
  await idp?.close()
  idp = undefined
  test = undefined
  server = undefined
  logs = []
})

const USERS: FakeOidcOptions['users'] = [
  {
    sub: 'u-alice',
    name: 'Alice Doe',
    email: 'alice@example.com',
    claims: {
      groups: ['CN=DBA,OU=Groups,DC=example,DC=com', 'CN=Devs,OU=Groups,DC=example,DC=com']
    },
    userinfo: { groups: 'Ops, QA' }
  },
  { sub: 'u-bob', claims: { preferred_username: 'bob' } }
]

async function setup(
  oidc: Partial<OidcConfig> = {},
  options: { idp?: Partial<FakeOidcOptions>; config?: Partial<ServerConfig> } = {}
): Promise<{ idp: FakeOidcProvider; test: TestApp }> {
  idp = new FakeOidcProvider({
    clientId: 'mongrove',
    clientSecret: 's3cret',
    users: USERS,
    ...options.idp
  })
  await idp.start()
  const config: OidcConfig = {
    issuer: idp.issuer,
    clientId: 'mongrove',
    clientSecret: 's3cret',
    tokenAuthMethod: 'auto',
    scopes: ['openid', 'profile', 'email'],
    redirectUri: `${ORIGIN}/auth/callback`,
    postLogoutRedirectUri: `${ORIGIN}/auth/signed-out`,
    logout: 'provider',
    clockToleranceSeconds: 30,
    allowHttp: true,
    groups: { ...DEFAULT_OIDC_GROUPS },
    ...oidc
  }
  test = await createTestApp({ auth: 'oidc', oidc: config, mockUsers: [], ...options.config })
  server = await startHttpServer(test.app, 0, { log: (message) => logs.push(message) })
  return { idp, test }
}

/** A browser: a cookie jar for Mongrove, manual redirects, the public URL mapped to the port. */
class Browser {
  readonly cookies = new Map<string, string>()

  private local(url: URL): URL {
    if (url.origin !== ORIGIN) return url
    const mapped = new URL(url.href)
    mapped.host = `127.0.0.1:${server?.port ?? 0}`
    return mapped
  }

  async request(
    target: string | URL,
    init: { method?: string; body?: string; headers?: Record<string, string> } = {}
  ): Promise<Page> {
    const url = new URL(target, ORIGIN)
    const isMongrove = url.origin === ORIGIN
    const headers: Record<string, string> = { ...init.headers }
    if (isMongrove && this.cookies.size > 0) {
      headers['cookie'] = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    }
    const response = await fetch(this.local(url), {
      method: init.method ?? 'GET',
      headers,
      redirect: 'manual',
      ...(init.body === undefined ? {} : { body: init.body })
    })
    if (isMongrove) {
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = '', ...attributes] = cookie.split(';')
        const index = pair.indexOf('=')
        const name = pair.slice(0, index)
        const value = pair.slice(index + 1)
        if (attributes.some((a) => a.trim() === 'Max-Age=0')) this.cookies.delete(name)
        else this.cookies.set(name, value)
      }
    }
    return { status: response.status, url, headers: response.headers, body: await response.text() }
  }

  /** Follows redirects (both servers) until a page answers; returns every hop. */
  async follow(target: string | URL, stopAt?: (url: URL) => boolean): Promise<Page[]> {
    const pages: Page[] = []
    let next: URL | undefined = new URL(target, ORIGIN)
    for (let hop = 0; next && hop < 12; hop++) {
      if (stopAt?.(next)) break
      const page = await this.request(next)
      pages.push(page)
      const location = page.headers.get('location')
      next =
        page.status >= 300 && page.status < 400 && location ? new URL(location, next) : undefined
    }
    return pages
  }
}

const last = (pages: Page[]): Page => {
  const page = pages.at(-1)
  if (!page) throw new Error('no page')
  return page
}

function sessionOf(browser: Browser): ReturnType<TestApp['app']['sessions']['get']> {
  if (!test) return Promise.resolve(undefined)
  return test.app.sessions.get(browser.cookies.get('mongrove_sid'))
}

describe('OIDC sign-in', () => {
  it('keeps a bounded number of pending sign-ins per client address', async () => {
    const { test } = await setup()
    const config = test.app.config.oidc
    if (!config) throw new Error('no OIDC config')
    const provider = new OidcAuthProvider({
      config,
      cookieSecure: true,
      log: () => undefined
    })
    const start = async (address: string): Promise<string> => {
      const headers: Record<string, string | string[]> = {}
      const response = {
        statusCode: 0,
        setHeader: (name: string, value: string | string[]) => {
          headers[name.toLowerCase()] = value
        },
        end: () => undefined
      } as unknown as ServerResponse
      const request = {
        url: '/auth/login',
        headers: {},
        socket: { remoteAddress: address }
      } as unknown as IncomingMessage
      await provider.start({ request, response, language: 'en', next: '/' })
      return String(headers['set-cookie'])
    }
    const cookie = await start('192.0.2.1')
    // Secure cookies: the binding cookie is __Secure- prefixed (it is scoped to /auth).
    expect(cookie).toMatch(/^__Secure-mongrove_oidc=[A-Za-z0-9_-]{43}; Path=\/auth;/)
    for (let i = 0; i < 3 * MAX_OIDC_TRANSACTIONS_PER_ADDRESS; i++) await start('198.51.100.9')
    // The flood only pushed out its own sign-ins.
    expect(provider.pendingCount).toBe(MAX_OIDC_TRANSACTIONS_PER_ADDRESS + 1)
  })

  it('signs in with authorization code + PKCE, state and nonce, and maps the profile', async () => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    const pages = await browser.follow('/some/page?x=1')

    // Mongrove → /auth/login → the provider → the callback → back to the page.
    const authorize = pages.find((p) => p.url.pathname === '/authorize')
    expect(authorize).toBeDefined()
    const params = authorize?.url.searchParams
    expect(params?.get('client_id')).toBe('mongrove')
    expect(params?.get('redirect_uri')).toBe(`${ORIGIN}/auth/callback`)
    expect(params?.get('scope')).toBe('openid profile email')
    expect(params?.get('code_challenge_method')).toBe('S256')
    expect(params?.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(params?.get('state')).toBeTruthy()
    expect(params?.get('nonce')).toBeTruthy()
    const callback = pages.find((p) => p.url.pathname === '/auth/callback')
    expect(callback?.status).toBe(303)
    expect(callback?.headers.get('location')).toBe('/some/page?x=1')
    expect(idp.tokenAuthMethods).toEqual(['client_secret_basic'])

    const session = await sessionOf(browser)
    expect(session?.user).toMatchObject({
      sub: 'u-alice',
      name: 'Alice Doe',
      email: 'alice@example.com',
      isAdmin: false
    })
    // Kept in memory for RP-initiated logout only.
    expect(session?.idToken).toMatch(/^ey/)
    // Groups from the ID token and UserInfo, merged ("both", the default), raw.
    expect(test?.app.access.listUsers().find((u) => u.sub === 'u-alice')?.lastSignInGroups).toEqual(
      ['CN=DBA,OU=Groups,DC=example,DC=com', 'CN=Devs,OU=Groups,DC=example,DC=com', 'Ops', 'QA']
    )
    // Tokens and secrets never reach the log.
    expect(logs.join('\n')).not.toMatch(/s3cret|ey[A-Za-z0-9_-]{20,}/)
    expect(logs).toContain('[auth] signed in: u-alice')
  })

  it('normalises the groups with the pattern and the case, and makes admins from them', async () => {
    const { idp } = await setup(
      {
        groups: {
          ...DEFAULT_OIDC_GROUPS,
          source: 'id_token',
          pattern: /^CN=([^,]+)/,
          case: 'lower'
        }
      },
      { config: { adminGroups: new Set(['dba']) } }
    )
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    await browser.follow('/')
    const user = test?.app.access.listUsers().find((u) => u.sub === 'u-alice')
    expect(user?.lastSignInGroups).toEqual(['dba', 'devs'])
    expect((await sessionOf(browser))?.user.isAdmin).toBe(true)
  })

  it('falls back to preferred_username for the name, and uses a public client', async () => {
    const { idp } = await setup(
      { clientSecret: undefined, tokenAuthMethod: 'auto' },
      { idp: { clientSecret: undefined } }
    )
    idp.autoApprove = 'u-bob'
    const browser = new Browser()
    await browser.follow('/')
    expect((await sessionOf(browser))?.user).toMatchObject({ sub: 'u-bob', name: 'bob' })
    expect(idp.tokenAuthMethods).toEqual(['none'])
  })

  it('uses client_secret_post when configured', async () => {
    const { idp } = await setup({ tokenAuthMethod: 'client_secret_post' })
    idp.autoApprove = 'u-bob'
    const browser = new Browser()
    await browser.follow('/')
    expect(await sessionOf(browser)).toBeDefined()
    expect(idp.tokenAuthMethods).toEqual(['client_secret_post'])
  })

  it('refuses a callback with another state, from another browser, or used twice', async () => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    const pages = await browser.follow('/', (url) => url.pathname === '/auth/callback')
    const back = new URL(String(last(pages).headers.get('location')))
    expect(back.pathname).toBe('/auth/callback')

    // Another browser (no binding cookie) cannot use it, and the attempt burns it.
    const intruder = new Browser()
    const stolen = await intruder.request(back)
    expect(stolen.status).toBe(400)
    expect(stolen.body).toContain('This sign-in took too long or was already used')
    expect((await browser.request(back)).status).toBe(400)

    // A forged state.
    const again = await browser.follow('/', (url) => url.pathname === '/auth/callback')
    const forged = new URL(String(last(again).headers.get('location')))
    forged.searchParams.set('state', 'forged')
    expect((await browser.request(forged)).status).toBe(400)
    expect(await sessionOf(browser)).toBeUndefined()
  })

  it('completes a sign-in once only', async () => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    const pages = await browser.follow('/', (url) => url.pathname === '/auth/callback')
    const back = new URL(String(last(pages).headers.get('location')))
    expect((await browser.request(back)).status).toBe(303)
    const replay = await browser.request(back)
    expect(replay.status).toBe(400)
  })

  it.each([
    ['a wrong nonce', { nonce: 'other' }],
    ['an expired ID token', { shiftSeconds: -3600 }],
    ['a token from the future', { shiftSeconds: 3600 }],
    ['another audience', { audience: 'someone-else' }],
    ['another issuer', { issuer: 'https://evil.example.com' }],
    ['a signature from an unknown key', { foreignKey: true }]
  ])('refuses %s', async (_label, tamper) => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    idp.tamper = tamper
    const browser = new Browser()
    const page = last(await browser.follow('/'))
    expect(page.url.pathname).toBe('/auth/callback')
    expect(page.status).toBe(400)
    expect(page.body).toContain('could not be verified')
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await sessionOf(browser)).toBeUndefined()
    expect(logs.some((m) => m.startsWith('[auth] OpenID Connect sign-in failed: '))).toBe(true)
  })

  it('accepts a small clock difference within the tolerance', async () => {
    const { idp } = await setup({ clockToleranceSeconds: 120 })
    idp.autoApprove = 'u-alice'
    // `exp` 60 s in the past (lifetime 30 s, shifted by -90 s).
    idp.tamper = { shiftSeconds: -90 }
    ;(idp.options as { idTokenLifetimeSeconds?: number }).idTokenLifetimeSeconds = 30
    const browser = new Browser()
    await browser.follow('/')
    expect(await sessionOf(browser)).toBeDefined()
  })

  it('shows the provider refusal with a retry link that keeps the return path', async () => {
    const { idp } = await setup()
    idp.denyWith = 'access_denied'
    const browser = new Browser()
    const page = last(await browser.follow('/reports?a=b'))
    expect(page.status).toBe(403)
    expect(page.body).toContain('did not sign you in')
    expect(page.body).toContain('href="/auth/login?returnTo=%2Freports%3Fa%3Db"')
    expect(logs).toContain('[auth] the identity provider refused the sign-in: access_denied')
  })

  it('shows the Italian error page for an Italian browser', async () => {
    const { idp } = await setup()
    idp.denyWith = 'access_denied'
    const browser = new Browser()
    const pages = await browser.follow('/', (url) => url.pathname === '/auth/callback')
    const back = new URL(String(last(pages).headers.get('location')))
    const page = await browser.request(back, { headers: { 'accept-language': 'it-IT,it;q=0.9' } })
    expect(page.body).toContain('Accesso non riuscito')
  })

  it('reports an unreachable provider', async () => {
    await setup({ issuer: 'http://127.0.0.1:9' })
    const page = await new Browser().request('/auth/login')
    expect(page.status).toBe(502)
    expect(page.body).toContain('cannot be reached')
  })

  it('has no sign-in form: POST /auth/login is refused', async () => {
    await setup()
    const page = await new Browser().request('/auth/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'sub=admin'
    })
    expect(page.status).toBe(405)
  })
})

describe('OIDC sign-out', () => {
  it('ends the session, then signs out at the provider (RP-initiated logout)', async () => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    await browser.follow('/')
    const idToken = (await sessionOf(browser))?.idToken
    expect(idToken).toBeDefined()

    const out = await browser.request('/auth/logout', {
      method: 'POST',
      headers: { origin: ORIGIN }
    })
    // A page that navigates on its own (the sign-out form's CSP would block a redirect).
    expect(out.status).toBe(200)
    expect(browser.cookies.has('mongrove_sid')).toBe(false)
    expect(test?.app.sessions.size).toBe(0)
    const match = /http-equiv="refresh" content="0;url=([^"]+)"/.exec(out.body)
    const target = new URL((match?.[1] ?? '').replace(/&amp;/g, '&'))
    expect(target.origin).toBe(idp.issuer)
    expect(target.pathname).toBe('/logout')

    const pages = await browser.follow(target)
    expect(idp.logouts).toEqual([
      {
        idTokenHint: idToken,
        postLogoutRedirectUri: `${ORIGIN}/auth/signed-out`,
        clientId: 'mongrove'
      }
    ])
    const signedOut = last(pages)
    expect(signedOut.url.pathname).toBe('/auth/signed-out')
    expect(signedOut.status).toBe(200)
    expect(signedOut.body).toContain('You signed out of Mongrove')
    expect(signedOut.body).toContain('href="/auth/login"')
  })

  it('signs out locally when the provider has no end-session endpoint, or when configured', async () => {
    const { idp } = await setup({}, { idp: { endSession: false } })
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    await browser.follow('/')
    const out = await browser.request('/auth/logout', {
      method: 'POST',
      headers: { origin: ORIGIN }
    })
    expect(out.status).toBe(303)
    expect(out.headers.get('location')).toBe('/auth/signed-out')
    expect(idp.logouts).toEqual([])
  })

  it('MONGROVE_OIDC_LOGOUT=local never goes to the provider', async () => {
    const { idp } = await setup({ logout: 'local' })
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    await browser.follow('/')
    const out = await browser.request('/auth/logout', {
      method: 'POST',
      headers: { origin: ORIGIN }
    })
    expect(out.headers.get('location')).toBe('/auth/signed-out')
  })

  it('refuses a cross-origin sign-out with the sign-in error page', async () => {
    const { idp } = await setup()
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    await browser.follow('/')
    const out = await browser.request('/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://evil.example.com' }
    })
    expect(out.status).toBe(403)
    expect(out.body).toContain('did not come from Mongrove')
    expect(await sessionOf(browser)).toBeDefined()
  })
})

describe('MCP authorization with OIDC sign-in', () => {
  const CALLBACK = 'http://127.0.0.1:33418/callback'

  async function registerClient(browser: Browser): Promise<string> {
    const res = await browser.request('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Test client', redirect_uris: [CALLBACK] })
    })
    expect(res.status).toBe(201)
    return (JSON.parse(res.body) as { client_id: string }).client_id
  }

  function authorizePath(clientId: string, challenge: string): string {
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'client-state',
      resource: `${ORIGIN}/mcp`,
      scope: 'mcp'
    })
    return `/oauth/authorize?${query.toString()}`
  }

  async function allow(browser: Browser, consent: Page): Promise<URL> {
    const request = /name="request" value="([^"]+)"/.exec(consent.body)?.[1] ?? ''
    const answer = await browser.request('/oauth/authorize', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ request, decision: 'allow' }).toString()
    })
    expect(answer.status).toBe(303)
    return new URL(String(answer.headers.get('location')))
  }

  it('delegates the sign-in to the provider, then asks for consent and issues tokens', async () => {
    const { idp } = await setup({}, { config: { mcp: true } })
    idp.autoApprove = 'u-alice'
    const browser = new Browser()
    const clientId = await registerClient(browser)
    const verifier = randomBytes(32).toString('base64url')
    const path = authorizePath(clientId, s256(verifier))

    const pages = await browser.follow(path)
    expect(pages.map((p) => p.url.pathname)).toEqual([
      '/oauth/authorize',
      '/auth/login',
      '/authorize',
      '/auth/callback',
      '/oauth/authorize'
    ])
    const consent = last(pages)
    expect(consent.status).toBe(200)
    expect(consent.body).toContain('Alice Doe')
    const back = await allow(browser, consent)
    expect(back.searchParams.get('state')).toBe('client-state')
    const code = back.searchParams.get('code') ?? ''

    const token = await browser.request('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: CALLBACK,
        code_verifier: verifier,
        resource: `${ORIGIN}/mcp`
      }).toString()
    })
    expect(token.status).toBe(200)
    expect(JSON.parse(token.body)).toMatchObject({ token_type: 'Bearer' })

    // With the grant and the session, the next authorization skips the consent…
    const verifier2 = randomBytes(32).toString('base64url')
    const direct = await browser.request(authorizePath(clientId, s256(verifier2)))
    expect(direct.status).toBe(302)
    expect(String(direct.headers.get('location'))).toMatch(
      /^http:\/\/127\.0\.0\.1:33418\/callback\?code=/
    )

    // …but right after a new OIDC sign-in it is asked once again.
    const fresh = new Browser()
    const again = await fresh.follow(authorizePath(clientId, s256(verifier2)))
    expect(last(again).status).toBe(200)
    expect(last(again).body).toContain('name="request"')
  })
})
