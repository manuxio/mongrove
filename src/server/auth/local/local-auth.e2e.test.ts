/**
 * End to end: the real HTTP server in local sign-in mode, driven like a browser (cookies,
 * Origin, forms), plus the admin IPC handlers (features/local-auth.md).
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC } from '@shared/ipc-contract'
import type { CreateLocalUserResponse, KnownUser } from '@shared/types/auth'
import type { AppInfo } from '@shared/types/settings'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServerApp, type ServerApp } from '../../app'
import { createAuthProvider, startHttpServer, type RunningServer } from '../../http/server'
import { signIn as signInDirect, testConfig } from '../../test-support'
import { LocalAuthProvider } from './local-provider'
import { base32Decode, hotp, totpStep } from './totp'

const ORIGIN = 'http://localhost:8080'
const FAST = { N: 2 ** 10, r: 8, p: 1 }
const ADMIN_PASSWORD = 'the first admin password'
const DAVE_PASSWORD = 'dave chose this one'
const FINN_PASSWORD = 'finn chose this one'

interface Reply {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

let dir: string
let app: ServerApp
let server: RunningServer
let provider: LocalAuthProvider
const logs: string[] = []

/** A browser: keeps its cookies, sends the Origin header on POST. */
class Browser {
  readonly cookies = new Map<string, string>()

  send(
    method: string,
    path: string,
    form?: Record<string, string>,
    origin = ORIGIN
  ): Promise<Reply> {
    const headers: Record<string, string> = {}
    if (this.cookies.size > 0) {
      headers['cookie'] = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    }
    const body = form ? new URLSearchParams(form).toString() : undefined
    if (method === 'POST') {
      headers['origin'] = origin
      headers['content-type'] = 'application/x-www-form-urlencoded'
    }
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port: server.port, method, path, headers },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            for (const cookie of res.headers['set-cookie'] ?? []) {
              const [pair = ''] = cookie.split(';')
              const index = pair.indexOf('=')
              const name = pair.slice(0, index)
              const value = pair.slice(index + 1)
              if (value === '' || /Max-Age=0/.test(cookie)) this.cookies.delete(name)
              else this.cookies.set(name, value)
            }
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8')
            })
          })
        }
      )
      req.on('error', reject)
      req.end(body)
    })
  }

  get(path = '/auth/login'): Promise<Reply> {
    return this.send('GET', path)
  }

  post(form: Record<string, string>, path = '/auth/login'): Promise<Reply> {
    return this.send('POST', path, form)
  }

  get sessionId(): string | undefined {
    return this.cookies.get('mongrove_sid')
  }
}

function secretOf(page: string): Buffer {
  const match = /<p class="secret">([A-Z2-7 ]+)<\/p>/.exec(page)
  expect(match).not.toBeNull()
  return base32Decode(match?.[1] ?? '')
}

function recoveryCodesOf(page: string): string[] {
  return [...page.matchAll(/<li>([A-Z2-9]{5}-[A-Z2-9]{5})<\/li>/g)].map((m) => m[1] ?? '')
}

/** A code of a step after the ones already used (the server refuses replays). */
let stepOffset = 0
function nextCode(secret: Buffer): string {
  stepOffset = Math.min(stepOffset + 1, 1)
  return hotp(secret, totpStep(Date.now()) + stepOffset)
}

/** Signs in through the pages and enrolls an authenticator; returns its secret. */
async function enroll(browser: Browser): Promise<{ secret: Buffer; codes: string[] }> {
  const page = await browser.get()
  expect(page.body).toContain('<svg class="qr"')
  const secret = secretOf(page.body)
  expect((await browser.post({ do: 'enroll', code: '000000' })).status).toBe(401)
  const step = totpStep(Date.now())
  expect((await browser.post({ do: 'enroll', code: hotp(secret, step) })).status).toBe(303)
  stepOffset = 0
  const codes = recoveryCodesOf((await browser.get()).body)
  expect(codes).toHaveLength(10)
  return { secret, codes }
}

async function adminClient(): Promise<Awaited<ReturnType<typeof signInDirect>>> {
  return signInDirect(app, { sub: 'admin', name: 'admin', isAdmin: true })
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-local-e2e-'))
  app = await createServerApp(
    testConfig(dir, {
      auth: 'local',
      local: { admin: 'admin', reset: false },
      admins: new Set(['admin']),
      mockUsers: []
    }),
    { localUsers: { scrypt: FAST }, log: (line) => logs.push(line), sessionWriteDelayMs: 5 }
  )
  // Every request of the test comes from 127.0.0.1: raise the per-address cap.
  provider = new LocalAuthProvider({
    store: app.localUsers ?? (await Promise.reject(new Error('No local store'))),
    sessions: app.sessions,
    admin: 'admin',
    publicUrl: ORIGIN,
    cookieSecure: false,
    trustedProxies: null,
    log: (line) => logs.push(line),
    addressLimit: { max: 1000, windowMs: 60_000 }
  })
  server = await startHttpServer(app, 0, { provider, log: (line) => logs.push(line) })
})

afterAll(async () => {
  provider.dispose()
  await server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('local sign-in, end to end', () => {
  const admin = new Browser()
  let adminSecret: Buffer
  let adminCodes: string[]
  let temporary: string
  const dave = new Browser()
  let daveSecret: Buffer
  let daveCodes: string[]
  let finnCodes: string[] = []

  it('logs the setup code and shows the administrator setup', async () => {
    const code = provider.setupCode.current()
    expect(logs.some((line) => line.includes(`use the setup code ${code}`))).toBe(true)
    const page = await admin.get()
    expect(page.status).toBe(200)
    expect(page.headers['content-security-policy']).toContain("default-src 'none'")
    expect(page.headers['cache-control']).toBe('no-store')
    expect(page.body).toContain('name="setupCode"')
    expect(page.body).toContain('value="admin"')
    expect(page.body).not.toContain('<script')
  })

  it('refuses a cross-origin form and a wrong setup code', async () => {
    const crossOrigin = await admin.send(
      'POST',
      '/auth/login',
      { do: 'setup', setupCode: provider.setupCode.current() },
      'https://evil.example'
    )
    expect(crossOrigin.status).toBe(403)
    const wrong = await admin.post({
      do: 'setup',
      setupCode: 'AAAA-AAAA-AAAA',
      password: ADMIN_PASSWORD,
      confirm: ADMIN_PASSWORD
    })
    expect(wrong.status).toBe(401)
    expect(wrong.body).toContain('Wrong setup code')
  })

  it('sets up the administrator: setup code, authenticator, recovery codes', async () => {
    const weak = await admin.post({
      do: 'setup',
      setupCode: provider.setupCode.current(),
      password: 'short',
      confirm: 'short'
    })
    expect(weak.status).toBe(400)
    const ok = await admin.post({
      do: 'setup',
      setupCode: provider.setupCode.current().toLowerCase(),
      password: ADMIN_PASSWORD,
      confirm: ADMIN_PASSWORD
    })
    expect(ok.status).toBe(303)
    expect(ok.headers.location).toBe('/auth/login')
    const pendingCookie = ok.headers['set-cookie']?.find((c) => c.startsWith('mongrove_pending='))
    expect(pendingCookie).toMatch(/Path=\/auth\/; HttpOnly; SameSite=Lax; Max-Age=300/)

    const enrolled = await enroll(admin)
    adminSecret = enrolled.secret
    adminCodes = enrolled.codes
    // Nothing is saved before the codes are acknowledged.
    expect(app.localUsers?.isSetUp('admin')).toBe(false)

    const done = await admin.post({ do: 'recoverySaved' })
    expect(done.status).toBe(303)
    expect(done.headers.location).toBe('/')
    expect(done.headers['set-cookie']?.[0]).toMatch(/^mongrove_sid=/)
    expect(admin.sessionId).toBeDefined()
    expect(app.localUsers?.isSetUp('admin')).toBe(true)
    expect(provider.setupCode.active).toBe(false)
    expect(app.sessions.sessionsOf('admin')[0]?.user.isAdmin).toBe(true)
    // The setup page is gone: the sign-in form shows.
    expect((await new Browser().get()).body).toContain('name="password"')
    expect((await new Browser().get()).body).not.toContain('name="setupCode"')
  })

  it('tells the renderer the sign-in mode', async () => {
    const client = await adminClient()
    const info = await client.call<AppInfo>(IPC.app.getInfo)
    expect(info.authMode).toBe('local')
  })

  it('lets an admin create a user with a temporary password; others are refused', async () => {
    const client = await adminClient()
    const created = await client.call<CreateLocalUserResponse>(IPC.admin.createLocalUser, {
      sub: 'Dave',
      name: 'Dave'
    })
    expect(created.user.sub).toBe('dave')
    expect(created.temporaryPassword).toHaveLength(20)
    temporary = created.temporaryPassword
    expect(app.access.getUser('dave')).toBeDefined()
    expect(logs.join('\n')).not.toContain(temporary)

    const users = await client.call<KnownUser[]>(IPC.admin.listUsers)
    expect(users.find((u) => u.sub === 'dave')?.local).toMatchObject({
      mustChangePassword: true,
      hasAuthenticator: false
    })
    expect(users.find((u) => u.sub === 'admin')?.local?.configured).toBe(true)

    const again = await client.invoke(IPC.admin.createLocalUser, { sub: 'dave' })
    expect(again.ok ? null : again.error.code).toBe('errors:admin.localAccountExists')
    const self = await client.invoke(IPC.admin.resetLocalPassword, { sub: 'admin' })
    expect(self.ok ? null : self.error.code).toBe('errors:admin.localAdminProtected')

    const bob = await signInDirect(app, { sub: 'bob', name: 'Bob', isAdmin: false })
    const refused = await bob.invoke(IPC.admin.createLocalUser, { sub: 'mallory' })
    expect(refused.ok ? null : refused.error.code).toBe('errors:auth.forbidden')
  })

  it('makes a new user change the temporary password and enroll at first sign-in', async () => {
    const wrong = await dave.post({ do: 'signIn', username: 'dave', password: 'not the one!' })
    expect(wrong.status).toBe(401)
    expect(wrong.body).toContain('Wrong username or password')

    expect((await dave.post({ do: 'signIn', username: 'DAVE', password: temporary })).status).toBe(
      303
    )
    expect((await dave.get()).body).toContain('name="confirm"')
    const mismatch = await dave.post({
      do: 'changePassword',
      password: DAVE_PASSWORD,
      confirm: 'something else'
    })
    expect(mismatch.status).toBe(400)
    const changed = await dave.post({
      do: 'changePassword',
      password: DAVE_PASSWORD,
      confirm: DAVE_PASSWORD
    })
    expect(changed.status).toBe(303)
    const enrolled = await enroll(dave)
    daveSecret = enrolled.secret
    daveCodes = enrolled.codes
    const done = await dave.post({ do: 'recoverySaved' })
    expect(done.status).toBe(303)
    expect(dave.sessionId).toBeDefined()
    expect(app.localUsers?.isSetUp('dave')).toBe(true)
    // The temporary password no longer works.
    const old = await new Browser().post({ do: 'signIn', username: 'dave', password: temporary })
    expect(old.status).toBe(401)
  })

  it('signs in with password and code, or with a recovery code (once)', async () => {
    const browser = new Browser()
    expect(
      (await browser.post({ do: 'signIn', username: 'dave', password: DAVE_PASSWORD })).status
    ).toBe(303)
    expect((await browser.get()).body).toContain('name="recoveryCode"')
    const signedIn = await browser.post({ do: 'code', code: nextCode(daveSecret) })
    expect(signedIn.status).toBe(303)
    expect(browser.sessionId).toBeDefined()

    const [recovery = ''] = daveCodes
    for (const expected of [303, 401]) {
      const other = new Browser()
      await other.post({ do: 'signIn', username: 'dave', password: DAVE_PASSWORD })
      const result = await other.post({ do: 'recovery', recoveryCode: recovery })
      expect(result.status).toBe(expected)
    }
    expect(logs.some((line) => line.includes('dave signed in with a recovery code'))).toBe(true)
    // A step without a pending sign-in is refused.
    expect((await new Browser().post({ do: 'code', code: '123456' })).status).toBe(400)
  })

  it('ends a pending sign-in after 3 wrong codes and locks the codes after 5 failures', async () => {
    const browser = new Browser()
    await browser.post({ do: 'signIn', username: 'dave', password: DAVE_PASSWORD })
    expect((await browser.post({ do: 'code', code: '000000' })).status).toBe(401)
    expect((await browser.post({ do: 'code', code: '000000' })).status).toBe(401)
    const third = await browser.post({ do: 'code', code: '000000' })
    expect(third.status).toBe(401)
    expect(third.body).toContain('name="username"')
    expect(browser.cookies.has('mongrove_pending')).toBe(false)

    // The reused recovery code of the previous test was the first failure: this is the fifth.
    expect(app.localUsers?.get('dave')).toMatchObject({ codeFailedAttempts: 4, failedAttempts: 0 })
    await browser.post({ do: 'signIn', username: 'dave', password: DAVE_PASSWORD })
    const locked = await browser.post({ do: 'code', code: '000000' })
    expect(locked.status).toBe(429)
    expect(locked.body).toContain('Too many attempts, try again later.')
    // The password still works; the codes are locked, even a right one.
    const right = new Browser()
    expect(
      (await right.post({ do: 'signIn', username: 'dave', password: DAVE_PASSWORD })).status
    ).toBe(303)
    expect((await right.post({ do: 'code', code: nextCode(daveSecret) })).status).toBe(429)
    expect(right.sessionId).toBeUndefined()

    const client = await adminClient()
    const users = await client.call<KnownUser[]>(IPC.admin.listUsers)
    expect(users.find((u) => u.sub === 'dave')?.local?.locked).toBe(true)
  })

  it('lets the right password and code in while the password step is locked', async () => {
    const client = await adminClient()
    const created = await client.call<CreateLocalUserResponse>(IPC.admin.createLocalUser, {
      sub: 'finn'
    })
    const finn = new Browser()
    await finn.post({ do: 'signIn', username: 'finn', password: created.temporaryPassword })
    await finn.post({ do: 'changePassword', password: FINN_PASSWORD, confirm: FINN_PASSWORD })
    const { secret, codes } = await enroll(finn)
    finnCodes = codes
    await finn.post({ do: 'recoverySaved' })
    expect(finn.sessionId).toBeDefined()

    // Somebody fails five times: the password step locks.
    for (let i = 0; i < 5; i++) {
      await new Browser().post({ do: 'signIn', username: 'finn', password: 'not the password' })
    }
    expect(app.localUsers?.isLocked('finn')).toBe(true)

    // Locked: any password leads to the code page, which explains the lock.
    const guesser = new Browser()
    expect(
      (await guesser.post({ do: 'signIn', username: 'finn', password: 'another guess!' })).status
    ).toBe(303)
    expect((await guesser.get()).body).toContain('Too many failed attempts on this account')
    const refused = await guesser.post({ do: 'code', code: nextCode(secret) })
    expect(refused.status).toBe(401)
    expect(refused.body).toContain('Too many failed attempts on this account')
    expect(guesser.sessionId).toBeUndefined()

    // The user: right password and right code.
    const user = new Browser()
    expect(
      (await user.post({ do: 'signIn', username: 'finn', password: FINN_PASSWORD })).status
    ).toBe(303)
    const signedIn = await user.post({ do: 'code', code: nextCode(secret) })
    expect(signedIn.status).toBe(303)
    expect(signedIn.headers.location).toBe('/')
    expect(user.sessionId).toBeDefined()
    expect(app.localUsers?.isLocked('finn')).toBe(false)
  })

  it('asks for the code before a forced password change', async () => {
    const client = await adminClient()
    const { temporaryPassword } = await client.call<{ temporaryPassword: string }>(
      IPC.admin.resetLocalPassword,
      { sub: 'finn' }
    )
    const finn = new Browser()
    expect(
      (await finn.post({ do: 'signIn', username: 'finn', password: temporaryPassword })).status
    ).toBe(303)
    const page = (await finn.get()).body
    expect(page).toContain('name="code"')
    expect(page).not.toContain('name="confirm"')
    // The change step cannot be reached before the code.
    const early = await finn.post({
      do: 'changePassword',
      password: 'finn chose another one',
      confirm: 'finn chose another one'
    })
    expect(early.status).toBe(400)
    await finn.post({ do: 'signIn', username: 'finn', password: temporaryPassword })
    // (The authenticator's codes of this time window are used up: a recovery code.)
    const recovery = await finn.post({ do: 'recovery', recoveryCode: finnCodes[0] ?? '' })
    expect(recovery.status).toBe(303)
    expect((await finn.get()).body).toContain('name="confirm"')
    const changed = await finn.post({
      do: 'changePassword',
      password: 'finn chose another one',
      confirm: 'finn chose another one'
    })
    expect(changed.status).toBe(303)
    expect(changed.headers.location).toBe('/')
    expect(finn.sessionId).toBeDefined()
    expect(app.localUsers?.get('finn')?.mustChangePassword).toBe(false)
  })

  it('refuses a disabled user and ends their sessions', async () => {
    const client = await adminClient()
    expect(app.sessions.sessionsOf('dave').length).toBeGreaterThan(0)
    const pat = await app.credentials.createToken('dave', {
      name: 'laptop',
      expiresInDays: 30,
      readOnly: false,
      connectionIds: null
    })
    expect(app.credentials.authenticate(pat.value, `${ORIGIN}/mcp`)?.sub).toBe('dave')
    await client.call(IPC.admin.setLocalUserDisabled, { sub: 'dave', disabled: true })
    expect(app.sessions.sessionsOf('dave')).toHaveLength(0)
    // Their MCP tokens are revoked, and no access remains.
    expect(app.credentials.authenticate(pat.value, `${ORIGIN}/mcp`)).toBeNull()
    expect(app.credentials.listTokens('dave')).toEqual([])

    const erin = await client.call<CreateLocalUserResponse>(IPC.admin.createLocalUser, {
      sub: 'erin'
    })
    await client.call(IPC.admin.setLocalUserDisabled, { sub: 'erin', disabled: true })
    const refused = await new Browser().post({
      do: 'signIn',
      username: 'erin',
      password: erin.temporaryPassword
    })
    expect(refused.status).toBe(403)
    expect(refused.body).toContain('This account is disabled')
    await client.call(IPC.admin.setLocalUserDisabled, { sub: 'erin', disabled: false })
    const allowed = await new Browser().post({
      do: 'signIn',
      username: 'erin',
      password: erin.temporaryPassword
    })
    expect(allowed.status).toBe(303)

    // Reset password: a new temporary password; remove: the account goes too.
    const reset = await client.call<{ temporaryPassword: string }>(IPC.admin.resetLocalPassword, {
      sub: 'erin'
    })
    expect(reset.temporaryPassword).not.toBe(erin.temporaryPassword)
    await client.call(IPC.admin.removeUser, { sub: 'erin' })
    expect(app.localUsers?.has('erin')).toBe(false)
  })

  it('changes the own password on the account page, keeping only the current session', async () => {
    const other = await adminClient()
    expect(await app.sessions.get(other.sessionId)).toBeDefined()
    const page = await admin.get('/auth/account')
    expect(page.status).toBe(200)
    expect(page.body).toContain('You have 10 recovery codes left.')
    const wrong = await admin.post(
      {
        do: 'changePassword',
        current: 'not my password',
        password: 'a brand new password',
        confirm: 'a brand new password'
      },
      '/auth/account'
    )
    expect(wrong.status).toBe(401)
    const ok = await admin.post(
      {
        do: 'changePassword',
        current: ADMIN_PASSWORD,
        password: 'a brand new password',
        confirm: 'a brand new password'
      },
      '/auth/account'
    )
    expect(ok.status).toBe(303)
    expect(ok.headers.location).toBe('/auth/account?done=passwordChanged')
    expect(await app.sessions.get(other.sessionId)).toBeUndefined()
    expect(await app.sessions.get(admin.sessionId)).toBeDefined()

    // New recovery codes need the password and a code; the old ones stop working.
    const codes = await admin.post(
      { do: 'newRecoveryCodes', current: 'a brand new password', code: nextCode(adminSecret) },
      '/auth/account'
    )
    expect(codes.status).toBe(303)
    const fresh = recoveryCodesOf((await admin.get('/auth/account')).body)
    expect(fresh).toHaveLength(10)
    expect(fresh).not.toContain(adminCodes[0])
    expect((await admin.post({ do: 'recoverySaved' }, '/auth/account')).headers.location).toBe(
      '/auth/account?done=recoveryChanged'
    )
    // Without a session the account page sends to the sign-in.
    expect((await new Browser().get('/auth/account')).status).toBe(303)
  })

  it('resets the first administrator at start with MONGROVE_LOCAL_ADMIN_RESET', async () => {
    const pat = await app.credentials.createToken('admin', {
      name: 'cli',
      expiresInDays: 30,
      readOnly: false,
      connectionIds: null
    })
    await app.credentials.flush()
    const warnings: string[] = []
    const restarted = await createServerApp(
      testConfig(dir, {
        auth: 'local',
        local: { admin: 'admin', reset: true },
        admins: new Set(['admin']),
        mockUsers: []
      }),
      { localUsers: { scrypt: FAST }, log: (line) => warnings.push(line) }
    )
    try {
      expect(warnings.join('\n')).toContain('MONGROVE_LOCAL_ADMIN_RESET=true')
      expect(restarted.localUsers?.isSetUp('admin')).toBe(false)
      expect(restarted.localUsers?.get('admin')).toMatchObject({
        passwordHash: null,
        totpSecret: null,
        recoveryCodes: []
      })
      // Other users keep their accounts; the administrator's MCP tokens are revoked.
      expect(restarted.localUsers?.isSetUp('dave')).toBe(true)
      expect(restarted.credentials.listTokens('admin')).toEqual([])
      expect(restarted.credentials.authenticate(pat.value, `${ORIGIN}/mcp`)).toBeNull()
      const lines: string[] = []
      const resetProvider = createAuthProvider(restarted, (line) => lines.push(line))
      resetProvider.prepare?.()
      expect(lines.some((line) => line.includes('is not set up'))).toBe(true)
      if (resetProvider instanceof LocalAuthProvider) resetProvider.dispose()
    } finally {
      await restarted.close()
    }
  })
})
