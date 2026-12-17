/**
 * Integration test of `/api/gridfs/<token>`: the real HTTP server against an in-memory
 * MongoDB, with links created through the IPC channels of signed-in users.
 */
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { GridFSBucket, MongoClient, type ObjectId } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { toIpc } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startHttpServer, type RunningServer } from '../http/server'
import {
  ALICE,
  BOB,
  CAROL,
  connectionConfig,
  createTestApp,
  signIn,
  type TestApp,
  type TestClient
} from '../test-support'

const ORIGIN = 'http://localhost:8080'
const MAX_UPLOAD = 4096
const DATA = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 256))

interface Response {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
}

let mongo: MongoMemoryServer
let client: MongoClient
let test: TestApp
let server: RunningServer
let fileId: ObjectId
let alice: TestClient
let bob: TestClient
let carol: TestClient

function send(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: Buffer | string } = {}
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
            body: Buffer.concat(chunks)
          })
        )
        res.on('error', reject)
      }
    )
    // The server may close the socket of a refused upload before the body is sent.
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET' || error.code === 'EPIPE') {
        resolve({ status: -1, headers: {}, body: Buffer.alloc(0) })
      } else reject(error)
    })
    req.end(options.body)
  })
}

const cookieOf = (user: TestClient): string => `mongrove_sid=${user.sessionId}`
const bucket = { connectionId: 'demo', database: 'media', bucket: 'fs' }

async function link(user: TestClient, purpose: 'media' | 'download'): Promise<string> {
  const { url } = await user.call<{ url: string }>(IPC.gridfs.createLink, {
    ...bucket,
    fileId: toIpc(fileId),
    purpose
  })
  return url
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  client = await MongoClient.connect(mongo.getUri())
  const upload = new GridFSBucket(client.db('media')).openUploadStream('clip.wav', {
    metadata: { contentType: 'audio/wav' }
  })
  await new Promise<void>((resolve, reject) => {
    upload.once('finish', () => resolve())
    upload.once('error', reject)
    upload.end(DATA)
  })
  fileId = upload.id

  test = await createTestApp({}, { gridFsMaxUploadBytes: MAX_UPLOAD })
  server = await startHttpServer(test.app, 0, { log: () => undefined })
  const port = Number(new URL(mongo.getUri()).port)
  alice = await signIn(test.app, ALICE)
  await alice.call(IPC.connections.save, {
    config: connectionConfig('demo', port, { name: 'Demo' }),
    secrets: {}
  })
  bob = await signIn(test.app, BOB)
  carol = await signIn(test.app, CAROL)
  await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'demo', access: 'read' })
  await alice.call(IPC.admin.setAssignment, {
    sub: 'carol',
    connectionId: 'demo',
    access: 'readwrite'
  })
  await bob.call(IPC.connections.connect, { connectionId: 'demo' })
  await carol.call(IPC.connections.connect, { connectionId: 'demo' })
})

afterAll(async () => {
  await server.close()
  await test.cleanup()
  await client.close()
  await mongo.stop()
})

describe('GET /api/gridfs/<token>', () => {
  it('streams the file to its session, with Range support', async () => {
    const url = await link(bob, 'media')
    expect(url).toMatch(/^\/api\/gridfs\/[A-Za-z0-9_-]{43}$/)
    const full = await send('GET', url, { headers: { cookie: cookieOf(bob) } })
    expect(full.status).toBe(200)
    expect(full.body).toEqual(DATA)
    expect(full.headers['content-type']).toBe('audio/wav')
    expect(full.headers['accept-ranges']).toBe('bytes')
    expect(full.headers['cache-control']).toBe('private, no-store')
    expect(full.headers['x-content-type-options']).toBe('nosniff')

    const part = await send('GET', url, {
      headers: { cookie: cookieOf(bob), range: 'bytes=100-299' }
    })
    expect(part.status).toBe(206)
    expect(part.headers['content-range']).toBe(`bytes 100-299/${DATA.length}`)
    expect(part.body).toEqual(DATA.subarray(100, 300))

    const tail = await send('GET', url, { headers: { cookie: cookieOf(bob), range: 'bytes=-10' } })
    expect(tail.body).toEqual(DATA.subarray(DATA.length - 10))
    const outside = await send('GET', url, {
      headers: { cookie: cookieOf(bob), range: 'bytes=5000-' }
    })
    expect(outside.status).toBe(416)
    const head = await send('HEAD', url, { headers: { cookie: cookieOf(bob) } })
    expect(head.status).toBe(200)
    expect(head.headers['content-length']).toBe(String(DATA.length))
    expect(head.body.length).toBe(0)
  })

  it('serves download links as attachments', async () => {
    const url = await link(bob, 'download')
    const res = await send('GET', url, { headers: { cookie: cookieOf(bob) } })
    expect(res.status).toBe(200)
    expect(res.headers['content-disposition']).toContain('attachment')
    expect(res.headers['content-disposition']).toContain('clip.wav')
  })

  it('needs the session that created the link', async () => {
    const url = await link(bob, 'media')
    expect((await send('GET', url)).status).toBe(401)
    expect((await send('GET', url, { headers: { cookie: 'mongrove_sid=forged' } })).status).toBe(
      401
    )
    // Another user, and another session of the same user, cannot use it.
    expect((await send('GET', url, { headers: { cookie: cookieOf(carol) } })).status).toBe(404)
    const bobAgain = await signIn(test.app, BOB)
    expect((await send('GET', url, { headers: { cookie: cookieOf(bobAgain) } })).status).toBe(404)
    expect(
      (await send('GET', `/api/gridfs/${'A'.repeat(43)}`, { headers: { cookie: cookieOf(bob) } }))
        .status
    ).toBe(404)
    expect((await send('GET', '/api/gridfs/..%2F..%2Fetc%2Fpasswd')).status).toBe(404)
    expect((await send('DELETE', url, { headers: { cookie: cookieOf(bob) } })).status).toBe(405)
  })

  it('refuses users without read access to the connection', async () => {
    const url = await link(bob, 'media')
    await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'demo', access: null })
    try {
      expect((await send('GET', url, { headers: { cookie: cookieOf(bob) } })).status).toBe(403)
    } finally {
      await alice.call(IPC.admin.setAssignment, {
        sub: 'bob',
        connectionId: 'demo',
        access: 'read'
      })
    }
  })

  it('forgets the links of a signed-out session', async () => {
    const session = await signIn(test.app, BOB)
    await session.call(IPC.connections.connect, { connectionId: 'demo' })
    const url = await link(session, 'media')
    await test.app.sessions.destroy(session.sessionId)
    expect((await send('GET', url, { headers: { cookie: cookieOf(session) } })).status).toBe(401)
    expect(test.app.gridFsLinks.peek(url.slice('/api/gridfs/'.length))).toBeUndefined()
  })
})

describe('POST /api/gridfs/<token>', () => {
  async function uploadLink(user: TestClient, size: number): Promise<string> {
    const { url, maxBytes } = await user.call<{ url: string; maxBytes: number }>(
      IPC.gridfs.createUploadLink,
      { ...bucket, filename: 'notes.txt', contentType: '', size }
    )
    expect(maxBytes).toBe(MAX_UPLOAD)
    return url
  }

  it('stores the body once, for a same-origin request with write access', async () => {
    const url = await uploadLink(carol, 5)
    const headers = { cookie: cookieOf(carol), origin: ORIGIN, 'content-type': 'text/plain' }
    expect(
      (
        await send('POST', url, {
          headers: { ...headers, origin: 'https://evil.example' },
          body: 'hello'
        })
      ).status
    ).toBe(403)
    const res = await send('POST', url, { headers, body: 'hello' })
    expect(res.status).toBe(201)
    const result = JSON.parse(res.body.toString('utf8')) as { bytes: number }
    expect(result.bytes).toBe(5)
    const stored = await client
      .db('media')
      .collection('fs.files')
      .findOne({ filename: 'notes.txt' })
    expect(stored).toMatchObject({ length: 5, metadata: { contentType: 'text/plain' } })
    // Single use.
    expect((await send('POST', url, { headers, body: 'again' })).status).toBe(404)
    // A media link cannot receive uploads, an upload link cannot be read.
    expect((await send('POST', await link(carol, 'media'), { headers, body: 'x' })).status).toBe(
      404
    )
    const other = await uploadLink(carol, 1)
    expect((await send('GET', other, { headers: { cookie: cookieOf(carol) } })).status).toBe(404)
  })

  it('refuses read-only users and oversized bodies', async () => {
    expect(
      await bob.invoke(IPC.gridfs.createUploadLink, {
        ...bucket,
        filename: 'x.txt',
        contentType: '',
        size: 1
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:auth.readOnlyAccess' } })
    expect(
      await carol.invoke(IPC.gridfs.createUploadLink, {
        ...bucket,
        filename: 'x.txt',
        contentType: '',
        size: MAX_UPLOAD + 1
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:gridfs.tooLarge' } })

    const headers = { cookie: cookieOf(carol), origin: ORIGIN }
    const declared = await send('POST', await uploadLink(carol, 10), {
      headers,
      body: Buffer.alloc(MAX_UPLOAD + 1)
    })
    expect([413, -1]).toContain(declared.status)
    // Chunked body without a length: the limit is enforced while streaming.
    const url = await uploadLink(carol, 10)
    const chunked = await new Promise<number>((resolve) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: server.port,
          method: 'POST',
          path: url,
          headers: { ...headers, 'transfer-encoding': 'chunked' }
        },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        }
      )
      req.on('error', () => resolve(-1))
      req.write(Buffer.alloc(MAX_UPLOAD))
      req.end(Buffer.alloc(MAX_UPLOAD))
    })
    expect([413, -1]).toContain(chunked)
    const names = await client
      .db('media')
      .collection('fs.files')
      .find({ filename: 'notes.txt' })
      .toArray()
    expect(names).toHaveLength(1)
  })
})
