/**
 * Integration test: the real HTTP + WebSocket server on a random port, against an
 * in-memory MongoDB, driven like a browser (cookies, Origin, frames).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { WebSocket } from 'ws'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import { SERVER_WS_MAX_FRAME, SERVER_WS_PATH, type ServerFrame } from '@shared/server-protocol'
import type { SavedConnection } from '@shared/types/connection'
import type { IpcResult } from '@shared/types/ipc'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CHANNEL_POLICY, type ChannelPolicyTable } from '../policy/channel-policy'
import { connectionConfig, createTestApp, eventually, type TestApp } from '../test-support'
import { startHttpServer, type RunningServer } from './server'

const ORIGIN = 'http://localhost:8080'

/** Test-only stub: `query:count` needs write access, so a read user must be refused. */
const POLICIES: ChannelPolicyTable = {
  ...CHANNEL_POLICY,
  [IPC.query.count]: { connection: 'write', connectionId: (request) => request.connectionId }
}

interface Response {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

let mongo: MongoMemoryServer
let mongoPort: number
let test: TestApp
let server: RunningServer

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

async function signIn(sub: string, groups?: string): Promise<string> {
  const form = new URLSearchParams({ sub })
  if (groups !== undefined) form.set('groups', groups)
  const res = await send('POST', '/auth/login', {
    headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  })
  expect(res.status).toBe(303)
  const cookie = res.headers['set-cookie']?.[0] ?? ''
  expect(cookie).toMatch(/^mongrove_sid=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax/)
  return cookie.split(';')[0] ?? ''
}

/** Opens a WebSocket; rejects with the HTTP status when the upgrade is refused. */
function openSocket(
  cookie: string | null,
  options: { origin?: string; path?: string } = {}
): Promise<Client> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {}
    if (cookie) headers['cookie'] = cookie
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}${options.path ?? SERVER_WS_PATH}`, {
      origin: options.origin ?? ORIGIN,
      headers
    })
    ws.once('unexpected-response', (_req, res) => reject(new Error(String(res.statusCode))))
    ws.once('error', reject)
    ws.once('open', () => resolve(new Client(ws)))
  })
}

class Client {
  readonly frames: ServerFrame[] = []
  closeCode: number | undefined
  private nextId = 1
  private readonly waiting = new Map<number, (result: IpcResult<unknown>) => void>()

  constructor(readonly ws: WebSocket) {
    ws.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString('utf8')) as ServerFrame
      this.frames.push(frame)
      if (frame.type === 'result') this.waiting.get(frame.id)?.(frame.result)
    })
    ws.on('close', (code) => {
      this.closeCode = code
    })
  }

  invoke(channel: string, request?: unknown): Promise<IpcResult<unknown>> {
    const id = this.nextId++
    return new Promise((resolve) => {
      this.waiting.set(id, resolve)
      this.ws.send(JSON.stringify({ type: 'invoke', id, channel, request }))
    })
  }

  async call<T>(channel: string, request?: unknown): Promise<T> {
    const result = await this.invoke(channel, request)
    if (!result.ok) throw new Error(result.error.code)
    return result.value as T
  }

  /** Bytes read from the network, before decompression. */
  bytesReceived(): number {
    return (this.ws as unknown as { _socket: Socket })._socket.bytesRead
  }

  close(): void {
    this.ws.close()
  }
}

const find = (operationId: string): unknown => ({
  connectionId: 'demo',
  database: 'shop',
  collection: 'orders',
  operationId,
  query: { filter: '{ n: { $gte: 2 } }', projection: '', sort: '', skip: 0, limit: 0 },
  page: 0,
  pageSize: 10
})

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  mongoPort = Number(new URL(mongo.getUri()).port)
  const client = await MongoClient.connect(mongo.getUri())
  await client
    .db('shop')
    .collection('orders')
    .insertMany([{ n: 1 }, { n: 2 }, { n: 3 }])
  // 70 documents of 1 MiB: 20 exceed the request limit (16 MiB), 70 the response limit.
  await client
    .db('shop')
    .collection('large')
    .insertMany(Array.from({ length: 70 }, () => ({ text: 'x'.repeat(1024 * 1024) })))
  await client.close()

  test = await createTestApp(
    {
      mockUsers: [
        { sub: 'alice', name: 'Alice', email: 'alice@example.com' },
        { sub: 'bob', name: 'Bob' },
        { sub: 'carol', name: 'Carol', groups: ['dba'] }
      ]
    },
    { policies: POLICIES }
  )
  const web = test.app.config.staticDir
  await mkdir(join(web, 'assets'), { recursive: true })
  await writeFile(join(web, 'index.html'), '<!doctype html><title>Mongrove</title>')
  await writeFile(join(web, 'assets', 'app-abc123.js'), 'console.log(1)')
  server = await startHttpServer(test.app, 0, { log: () => undefined })
})

afterAll(async () => {
  await server.close()
  await test.cleanup()
  await mongo.stop()
})

describe('HTTP', () => {
  it('answers the health probes with security headers', async () => {
    const health = await send('GET', '/healthz')
    expect(health.status).toBe(200)
    expect(health.headers['x-content-type-options']).toBe('nosniff')
    expect(health.headers['referrer-policy']).toBe('same-origin')
    expect(health.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect((await send('GET', '/readyz')).status).toBe(200)
  })

  it('redirects to the sign-in page without a session', async () => {
    expect((await send('GET', '/')).headers.location).toBe('/auth/login')
    expect((await send('GET', '/db/shop?x=1')).headers.location).toBe(
      '/auth/login?returnTo=%2Fdb%2Fshop%3Fx%3D1'
    )
    const page = await send('GET', '/auth/login', { headers: { 'accept-language': 'it-IT,it' } })
    expect(page.status).toBe(200)
    expect(page.body).toContain('Accesso simulato')
    expect(page.body).toContain('value="alice"')
    expect(page.body).not.toContain('<script')
    expect(page.headers['content-security-policy']).toContain("default-src 'none'")
    expect((await send('GET', '/auth/login')).body).toContain('Simulated sign-in')
  })

  it('refuses sign-in and sign-out from another origin', async () => {
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    expect((await send('POST', '/auth/login', { headers: form, body: 'sub=bob' })).status).toBe(403)
    const evil = { ...form, origin: 'https://evil.example' }
    expect((await send('POST', '/auth/login', { headers: evil, body: 'sub=bob' })).status).toBe(403)
    const viaReferer = { ...form, referer: `${ORIGIN}/auth/login` }
    expect(
      (await send('POST', '/auth/login', { headers: viaReferer, body: 'sub=bob' })).status
    ).toBe(303)
    expect((await send('POST', '/auth/logout', { headers: evil })).status).toBe(403)
    expect((await send('GET', '/auth/logout')).status).toBe(405)
    const invalid = await send('POST', '/auth/login', {
      headers: { ...form, origin: ORIGIN },
      body: 'sub='
    })
    expect(invalid.status).toBe(400)
  })

  it('serves the app to signed-in users, assets to anyone', async () => {
    const cookie = await signIn('bob')
    const index = await send('GET', '/', { headers: { cookie } })
    expect(index.status).toBe(200)
    expect(index.body).toContain('<title>Mongrove</title>')
    expect(index.headers['content-security-policy']).toContain(
      `connect-src 'self' ws://localhost:8080`
    )
    expect(index.headers['cache-control']).toBe('no-store')
    // SPA fallback
    expect((await send('GET', '/any/route', { headers: { cookie } })).body).toContain('Mongrove')
    const asset = await send('GET', '/assets/app-abc123.js')
    expect(asset.headers['cache-control']).toContain('immutable')
    expect(asset.headers['content-type']).toContain('text/javascript')
    expect((await send('GET', '/assets/missing.js')).status).toBe(404)
    expect((await send('GET', '/%2e%2e/%2e%2e/package.json')).status).toBe(404)
    expect((await send('GET', '/api/other')).status).toBe(404)
  })
})

describe('WebSocket', () => {
  it('refuses upgrades without a session, from another origin or on another path', async () => {
    const cookie = await signIn('bob')
    await expect(openSocket(null)).rejects.toThrow('401')
    await expect(openSocket('mongrove_sid=forged')).rejects.toThrow('401')
    await expect(openSocket(cookie, { origin: 'https://evil.example' })).rejects.toThrow('403')
    await expect(openSocket(cookie, { path: '/api/other' })).rejects.toThrow('404')
    const ok = await openSocket(cookie)
    ok.close()
  })

  it('signs in, lists, queries, and refuses a read user on a write channel', async () => {
    // The admin creates a connection and gives Bob read, Carol read & write access.
    const admin = await openSocket(await signIn('alice'))
    await admin.call(IPC.connections.save, {
      config: connectionConfig('demo', mongoPort, { name: 'Demo' }),
      secrets: { password: 'never-sent' }
    })
    await admin.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'demo', access: 'read' })
    await signIn('carol')
    await admin.call(IPC.admin.setAssignment, {
      sub: 'carol',
      connectionId: 'demo',
      access: 'readwrite'
    })

    const bob = await openSocket(await signIn('bob'))
    const list = await bob.call<SavedConnection[]>(IPC.connections.list)
    expect(list.map((c) => [c.config.name, c.access])).toEqual([['Demo', 'read']])
    expect(await bob.call(IPC.app.getInfo)).toMatchObject({ mode: 'server', user: { sub: 'bob' } })
    await bob.call(IPC.connections.connect, { connectionId: 'demo' })
    const found = await bob.call<{ documents: unknown[] }>(IPC.query.find, find('f1'))
    expect(found.documents).toHaveLength(2)
    expect(await bob.invoke(IPC.query.count, find('c1'))).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.readOnlyAccess' }
    })
    expect(await bob.invoke(IPC.connections.delete, { connectionId: 'demo' })).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })

    const carol = await openSocket(await signIn('carol'))
    await carol.call(IPC.connections.connect, { connectionId: 'demo' })
    expect(await carol.call(IPC.query.count, find('c2'))).toMatchObject({ count: 2 })

    // Live revocation reaches Bob's socket.
    await admin.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'demo', access: null })
    await eventually(() =>
      expect(bob.frames).toContainEqual({
        type: 'event',
        channel: IPC_EVENTS.access.changed,
        payload: null
      })
    )
    expect(JSON.stringify([admin.frames, bob.frames, carol.frames])).not.toContain('never-sent')
    for (const client of [admin, bob, carol]) client.close()
  })

  it('sends results over 16 MiB, and says so when one is too large', async () => {
    const admin = await openSocket(await signIn('alice'))
    await admin.call(IPC.connections.save, {
      config: connectionConfig('large', mongoPort, { name: 'Large' })
    })
    await admin.call(IPC.connections.connect, { connectionId: 'large' })
    const page = (operationId: string, pageSize: number): unknown => ({
      connectionId: 'large',
      database: 'shop',
      collection: 'large',
      operationId,
      query: { filter: '', projection: '', sort: '', skip: 0, limit: 0 },
      page: 0,
      pageSize
    })
    const found = await admin.call<{ documents: unknown[] }>(IPC.query.find, page('l1', 20))
    expect(found.documents).toHaveLength(20)
    // Compressed on the wire (permessage-deflate).
    expect(admin.ws.extensions).toContain('permessage-deflate')
    expect(admin.bytesReceived()).toBeLessThan(2 * 1024 * 1024)
    expect(await admin.invoke(IPC.query.find, page('l2', 100))).toMatchObject({
      ok: false,
      error: { code: 'errors:ipc.responseTooLarge' }
    })
    // In groups the same page has no such limit (features/progressive-results.md).
    type Group = { documents: unknown[]; more?: string }
    let group = await admin.call<Group>(IPC.query.find, {
      ...(page('l3', 100) as object),
      maxBytes: 256 * 1024 * 1024
    })
    let read = group.documents.length
    while (group.more === 'next') {
      group = await admin.call<Group>(IPC.query.findNext, {
        connectionId: 'large',
        operationId: 'l3'
      })
      read += group.documents.length
    }
    expect(read).toBe(70)
    admin.close()
  })

  it('mock sign-in: test users carry their configured groups, the free form takes groups', async () => {
    const page = await send('GET', '/auth/login')
    expect(page.body).toContain('name="groups"')
    expect(page.body).toContain('dba')

    // Carol is configured with the dba claim.
    const carol = await openSocket(await signIn('carol'))
    expect(await carol.call(IPC.app.getInfo)).toMatchObject({
      user: { sub: 'carol', groups: ['dba'] }
    })
    carol.close()
    // A free sign-in with groups (spaces and duplicates are fine).
    const gina = await openSocket(await signIn('gina', ' devs, ops ,devs'))
    expect(await gina.call(IPC.app.getInfo)).toMatchObject({
      user: { sub: 'gina', groups: ['devs', 'ops'] }
    })
    gina.close()
    expect(test.app.access.getUser('gina')?.groups).toEqual([
      { id: 'devs', sources: ['signIn'] },
      { id: 'ops', sources: ['signIn'] }
    ])
    // Any value is accepted, as a provider would send it; semicolons allow commas in values.
    const hana = await openSocket(await signIn('hana', 'CN=DBA,OU=Groups; Domain Users'))
    hana.close()
    expect(test.app.access.getUser('hana')?.lastSignInGroups).toEqual([
      'CN=DBA,OU=Groups',
      'Domain Users'
    ])
    // Unmatched values give no group until an admin links them.
    expect(test.app.access.getUser('hana')?.groups).toEqual([])
    // Values that are too long are refused with the form again.
    const long = 'x'.repeat(257)
    const refused = await send('POST', '/auth/login', {
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: `sub=gina&groups=${long}`
    })
    expect(refused.status).toBe(400)
    expect(refused.body).toContain(`value="${long}"`)
  })

  it('ends the sockets of a signed-out session', async () => {
    const cookie = await signIn('bob')
    const socket = await openSocket(cookie)
    const out = await send('POST', '/auth/logout', { headers: { origin: ORIGIN, cookie } })
    expect(out.status).toBe(303)
    expect(out.headers.location).toBe('/auth/login')
    expect(out.headers['set-cookie']?.[0]).toContain('Max-Age=0')
    await eventually(() => expect(socket.closeCode).toBe(4401))
    expect(socket.frames).toContainEqual({ type: 'sessionEnded', reason: 'signedOut' })
    await expect(openSocket(cookie)).rejects.toThrow('401')
  })

  it('answers an expired session with sessionExpired', async () => {
    const cookie = await signIn('bob')
    const socket = await openSocket(cookie)
    const sid = cookie.split('=')[1] ?? ''
    // Expire it without going through the store's sweep: drop it silently.
    ;(test.app.sessions as unknown as { sessions: Map<string, unknown> }).sessions.delete(sid)
    expect(await socket.invoke(IPC.settings.get)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.sessionExpired' }
    })
    await eventually(() => expect(socket.closeCode).toBe(4401))
  })

  it('refuses malformed and oversized frames', async () => {
    const cookie = await signIn('bob')
    const a = await openSocket(cookie)
    a.ws.send('not json')
    await eventually(() => expect(a.closeCode).toBe(1007))
    const b = await openSocket(cookie)
    b.ws.send(JSON.stringify({ type: 'nope' }))
    await eventually(() => expect(b.closeCode).toBe(1008))
    const c = await openSocket(cookie)
    c.ws.send('x'.repeat(SERVER_WS_MAX_FRAME + 1))
    // 1009 (message too big); the client may only see the abrupt close (1006) while sending.
    await eventually(() => expect([1006, 1009]).toContain(c.closeCode))
    const d = await openSocket(cookie)
    expect(await d.invoke('nope:nope')).toMatchObject({
      ok: false,
      error: { code: 'errors:ipc.invalidRequest' }
    })
    d.close()
  })
})

describe('HTTPS deployment', () => {
  const PUBLIC = 'https://mongrove.example.com'
  let secure: TestApp
  let secureServer: RunningServer

  beforeAll(async () => {
    secure = await createTestApp({
      publicUrl: PUBLIC,
      publicOrigin: PUBLIC,
      allowedOrigins: new Set([PUBLIC]),
      cookieSecure: true
    })
    const web = secure.app.config.staticDir
    await mkdir(web, { recursive: true })
    await writeFile(join(web, 'index.html'), '<!doctype html><title>Mongrove</title>')
    secureServer = await startHttpServer(secure.app, 0, { log: () => undefined })
  })

  afterAll(async () => {
    await secureServer.close()
    await secure.cleanup()
  })

  function sendSecure(
    method: string,
    path: string,
    options: { headers?: Record<string, string>; body?: string } = {}
  ): Promise<Response> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: secureServer.port,
          method,
          path,
          headers: options.headers ?? {}
        },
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

  it('sends HSTS over HTTPS only', async () => {
    expect((await sendSecure('GET', '/healthz')).headers['strict-transport-security']).toBe(
      'max-age=31536000'
    )
    expect((await send('GET', '/healthz')).headers['strict-transport-security']).toBeUndefined()
  })

  it('uses a __Host- session cookie and ignores the plain one', async () => {
    const res = await sendSecure('POST', `/auth/login?returnTo=${encodeURIComponent('/db/x')}`, {
      headers: { origin: PUBLIC, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'sub=bob'
    })
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe('/db/x')
    const cookie = res.headers['set-cookie']?.[0] ?? ''
    expect(cookie).toMatch(
      /^__Host-mongrove_sid=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/
    )
    const id = (cookie.split(';')[0] ?? '').split('=')[1] ?? ''
    const signedIn = await sendSecure('GET', '/', {
      headers: { cookie: `__Host-mongrove_sid=${id}` }
    })
    expect(signedIn.status).toBe(200)
    const plain = await sendSecure('GET', '/', { headers: { cookie: `mongrove_sid=${id}` } })
    expect(plain.status).toBe(302)
  })

  it('never redirects to another origin after sign-in', async () => {
    for (const target of ['/\t/evil.example', '//evil.example', '/\\evil.example']) {
      const res = await sendSecure('POST', `/auth/login?returnTo=${encodeURIComponent(target)}`, {
        headers: { origin: PUBLIC, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'sub=bob'
      })
      expect(res.headers.location, JSON.stringify(target)).toBe('/')
    }
  })
})
