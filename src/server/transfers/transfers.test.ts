/**
 * Server mode import / export (features/import-export.md): the upload and download routes
 * over real HTTP, and jobs through the registrar, against an in-memory MongoDB.
 */
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { SERVER_HTTP } from '@shared/server-protocol'
import {
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_IMPORT_OPTIONS,
  IMPORT_EXPORT_ERROR_CODES,
  type JobInfo,
  type StartJobResponse
} from '@shared/types/import-export'
import type { IpcResult } from '@shared/types/ipc'
import { startHttpServer, type RunningServer } from '../http/server'
import { connectionConfig, createTestApp, type TestApp } from '../test-support'
import { contentDisposition, handleTransferRequest } from './transfer-routes'
import {
  MAX_PARALLEL_UPLOADS_PER_USER,
  TooManyUploadsError,
  TransferStore,
  UploadTooLargeError,
  uploadDisplayName
} from './transfer-store'

const ORIGIN = 'http://localhost:8080'
const CONNECTION_ID = 'c1'
const MAX = 4096

interface Response {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

let mongo: MongoMemoryServer
let client: MongoClient
let test: TestApp
let server: RunningServer
const cookies: Record<string, string> = {}

function send(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string | Buffer } = {}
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

async function signIn(sub: string): Promise<string> {
  const res = await send('POST', SERVER_HTTP.login, {
    headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ sub }).toString()
  })
  return res.headers['set-cookie']?.[0]?.split(';')[0] ?? ''
}

function upload(
  sub: string | null,
  body: string,
  headers: Record<string, string> = {}
): Promise<Response> {
  return send(
    'POST',
    `${SERVER_HTTP.transferUpload}?name=${encodeURIComponent('../data.ndjson')}`,
    {
      headers: {
        origin: ORIGIN,
        'content-type': 'application/octet-stream',
        ...(sub ? { cookie: cookies[sub] ?? '' } : {}),
        ...headers
      },
      body
    }
  )
}

async function invoke<T>(
  sub: string,
  channel: InvokeChannel,
  request: unknown
): Promise<IpcResult<T>> {
  const session = await test.app.sessions.get(cookies[sub]?.split('=')[1])
  if (!session) throw new Error('no session')
  return (await test.app.registrar.invoke(channel, request, {
    user: session.user,
    sessionId: session.id,
    socketId: 0
  })) as IpcResult<T>
}

async function finishedJob(sub: string, jobId: string): Promise<JobInfo> {
  await test.app.jobs.idle()
  const job = test.app.jobs.get(sub, jobId)
  if (!job) throw new Error('no job')
  return job
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  client = await MongoClient.connect(mongo.getUri())
  test = await createTestApp({ maxImportBytes: MAX })
  const { app } = test
  await app.connections.store.save(
    connectionConfig(CONNECTION_ID, Number(new URL(mongo.getUri()).port))
  )
  for (const sub of ['bob', 'carol']) await app.access.recordSignIn({ sub, name: sub })
  await app.access.setAssignment('bob', CONNECTION_ID, 'read')
  await app.access.setAssignment('carol', CONNECTION_ID, 'readwrite')
  server = await startHttpServer(app, 0, { log: () => undefined })
  for (const sub of ['bob', 'carol']) cookies[sub] = await signIn(sub)
  for (const sub of ['bob', 'carol']) {
    expect((await invoke(sub, IPC.connections.connect, { connectionId: CONNECTION_ID })).ok).toBe(
      true
    )
  }
  await client
    .db('tdb')
    .collection('source')
    .insertMany([{ n: 1 }, { n: 2 }])
})

afterAll(async () => {
  await server.close()
  await test.cleanup()
  await client.close()
  await mongo.stop()
})

describe('uploads', () => {
  it('need a session, the same origin, write access somewhere and a size within the limit', async () => {
    expect((await upload(null, '{}')).status).toBe(401)
    expect((await upload('carol', '{}', { origin: 'http://evil.example' })).status).toBe(403)
    expect((await upload('bob', '{}')).status).toBe(403)
    expect((await upload('carol', 'x'.repeat(MAX + 1))).status).toBe(413)
    // Without Content-Length (chunked), the limit is enforced while streaming.
    const chunked = await send('POST', SERVER_HTTP.transferUpload, {
      headers: { origin: ORIGIN, cookie: cookies['carol'] ?? '', 'transfer-encoding': 'chunked' },
      body: 'y'.repeat(MAX + 10)
    })
    expect(chunked.status).toBe(413)
    expect(
      (
        await send('GET', SERVER_HTTP.transferUpload, {
          headers: { cookie: cookies['carol'] ?? '' }
        })
      ).status
    ).toBe(405)
  })

  it('import an uploaded file once, for its owner only', async () => {
    const res = await upload('carol', '{"a":1}\n{"a":2}\n')
    expect(res.status).toBe(200)
    const { id, size } = JSON.parse(res.body) as { id: string; size: number }
    expect(size).toBe(16)
    // Bob cannot read Carol's upload.
    const peek = await invoke('bob', IPC.importExport.previewImport, {
      file: { kind: 'upload', id },
      format: 'ndjson',
      options: { delimiter: 'auto', header: true, types: 'infer', ignoreEmpty: true }
    })
    expect(peek).toMatchObject({
      ok: false,
      error: { code: IMPORT_EXPORT_ERROR_CODES.uploadNotFound }
    })
    // Bob cannot import (read access): refused by policy.
    const request = {
      connectionId: CONNECTION_ID,
      database: 'tdb',
      collection: 'imported',
      file: { kind: 'upload', id },
      format: 'ndjson',
      options: DEFAULT_IMPORT_OPTIONS
    }
    expect(await invoke('bob', IPC.importExport.import, request)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.readOnlyAccess' }
    })
    // A local path is not available in server mode.
    expect(
      await invoke('carol', IPC.importExport.import, {
        ...request,
        file: { kind: 'path', path: '/etc/passwd' }
      })
    ).toMatchObject({ ok: false, error: { code: IMPORT_EXPORT_ERROR_CODES.notSupported } })
    const started = await invoke<StartJobResponse>('carol', IPC.importExport.import, request)
    if (!started.ok) throw new Error(started.error.code)
    const job = await finishedJob('carol', started.value.jobId)
    expect(job.result?.inserted).toBe(2)
    expect(job.target).toBe('data.ndjson')
    expect(await client.db('tdb').collection('imported').countDocuments()).toBe(2)
    // The upload is gone once imported.
    expect(await invoke('carol', IPC.importExport.import, request)).toMatchObject({
      ok: false,
      error: { code: IMPORT_EXPORT_ERROR_CODES.uploadNotFound }
    })
    // Jobs are per user.
    expect(await invoke<JobInfo[]>('bob', IPC.jobs.list, undefined)).toEqual({
      ok: true,
      value: []
    })
  })
})

describe('downloads', () => {
  it('export to a download that only its owner can fetch, until dismissed', async () => {
    const started = await invoke<StartJobResponse>('bob', IPC.importExport.export, {
      connectionId: CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: 'tdb', collection: 'source' }] },
      format: 'csv',
      options: { ...DEFAULT_EXPORT_OPTIONS, fields: ['n'] },
      target: { kind: 'download' }
    })
    if (!started.ok) throw new Error(started.error.code)
    const job = await finishedJob('bob', started.value.jobId)
    const download = job.result?.download
    expect(download?.fileName).toBe('source.csv')
    const path = `${SERVER_HTTP.transferDownloadPrefix}${download?.token ?? ''}`

    const ok = await send('GET', path, { headers: { cookie: cookies['bob'] ?? '' } })
    expect(ok.status).toBe(200)
    expect(ok.body).toBe('n\n1\n2\n')
    expect(ok.headers['content-disposition']).toBe(contentDisposition('source.csv'))
    expect(ok.headers['content-type']).toBe('application/octet-stream')
    expect(ok.headers['x-content-type-options']).toBe('nosniff')
    expect((await send('GET', path, { headers: { cookie: cookies['carol'] ?? '' } })).status).toBe(
      404
    )
    expect((await send('GET', path)).status).toBe(401)
    expect(
      (
        await send('GET', `${SERVER_HTTP.transferDownloadPrefix}..%2F..%2Fetc`, {
          headers: { cookie: cookies['bob'] ?? '' }
        })
      ).status
    ).toBe(404)
    expect((await send('POST', path, { headers: { cookie: cookies['bob'] ?? '' } })).status).toBe(
      405
    )

    expect((await invoke('bob', IPC.jobs.dismiss, { jobId: job.id })).ok).toBe(true)
    expect((await send('GET', path, { headers: { cookie: cookies['bob'] ?? '' } })).status).toBe(
      404
    )
  })

  it('zips several collections and refuses desktop targets', async () => {
    await client.db('tdb').collection('other').insertOne({ x: 1 })
    const started = await invoke<StartJobResponse>('bob', IPC.importExport.export, {
      connectionId: CONNECTION_ID,
      source: {
        kind: 'namespaces',
        namespaces: [
          { database: 'tdb', collection: 'source' },
          { database: 'tdb', collection: 'other' }
        ]
      },
      format: 'bson',
      options: DEFAULT_EXPORT_OPTIONS,
      target: { kind: 'download' }
    })
    if (!started.ok) throw new Error(started.error.code)
    const job = await finishedJob('bob', started.value.jobId)
    expect(job.result?.download?.fileName).toBe('tdb.zip')
    expect(job.result?.files).toHaveLength(4)

    expect(
      await invoke('bob', IPC.importExport.export, {
        connectionId: CONNECTION_ID,
        source: { kind: 'namespaces', namespaces: [{ database: 'tdb', collection: 'source' }] },
        format: 'json',
        options: DEFAULT_EXPORT_OPTIONS,
        target: { kind: 'file', path: '/tmp/x.json' }
      })
    ).toMatchObject({ ok: false, error: { code: IMPORT_EXPORT_ERROR_CODES.notSupported } })
  })

  it('downloads Excel workbooks and zip-compressed files', async () => {
    const names: string[] = []
    for (const [format, compression] of [
      ['xlsx', 'none'],
      ['csv', 'zip'],
      ['xlsx', 'zip']
    ] as const) {
      const started = await invoke<StartJobResponse>('bob', IPC.importExport.export, {
        connectionId: CONNECTION_ID,
        source: { kind: 'namespaces', namespaces: [{ database: 'tdb', collection: 'source' }] },
        format,
        options: { ...DEFAULT_EXPORT_OPTIONS, compression },
        target: { kind: 'download' }
      })
      if (!started.ok) throw new Error(started.error.code)
      const job = await finishedJob('bob', started.value.jobId)
      const download = job.result?.download
      names.push(`${download?.fileName ?? ''}:${job.result?.files.join(',') ?? ''}`)
      const res = await send(
        'GET',
        `${SERVER_HTTP.transferDownloadPrefix}${download?.token ?? ''}`,
        {
          headers: { cookie: cookies['bob'] ?? '' }
        }
      )
      expect(res.status).toBe(200)
      expect(res.body.startsWith('PK')).toBe(true)
    }
    expect(names).toEqual([
      'source.xlsx:source.xlsx',
      'source.zip:source.csv',
      'source.zip:source.xlsx'
    ])
  })

  it('keeps files only under random names in the transfers folder', async () => {
    const names = await readdir(test.app.transfers.dir)
    for (const name of names) expect(name).toMatch(/^(up|out)-[0-9a-f-]{36}$/)
  })
})

describe('helpers', () => {
  it('cleans display names and encodes Content-Disposition', () => {
    expect(uploadDisplayName('C:\\Users\\x\\data\u0001.csv')).toBe('data.csv')
    expect(uploadDisplayName('')).toBe('upload')
    expect(contentDisposition('dàta "x".json')).toBe(
      `attachment; filename="d_ta _x_.json"; filename*=UTF-8''d%C3%A0ta%20%22x%22.json`
    )
  })

  it('ignores other paths', async () => {
    const handled = await handleTransferRequest(
      {
        sessions: test.app.sessions,
        transfers: test.app.transfers,
        allowedOrigins: new Set([ORIGIN]),
        canImport: () => true
      },
      {} as never,
      {} as never,
      new URL('http://localhost/api/other')
    )
    expect(handled).toBe(false)
  })
})

describe('transfer store limits', () => {
  it('shares the size limit among parallel uploads of a user and caps how many run', async () => {
    const data = await mkdtemp(join(tmpdir(), 'mongrove-transfers-'))
    const store = new TransferStore(data, { maxUploadBytes: 100 })
    await store.init()
    try {
      const bodies = Array.from({ length: MAX_PARALLEL_UPLOADS_PER_USER }, () => new PassThrough())
      const pending = bodies.map((body) => store.receive('ann', 'a.json', body))
      // A third one at the same time is refused before reading anything.
      await expect(store.receive('ann', 'c.json', new PassThrough())).rejects.toBeInstanceOf(
        TooManyUploadsError
      )
      // Another user is not affected.
      const other = new PassThrough()
      const otherDone = store.receive('ben', 'b.json', other)
      other.end(Buffer.alloc(80))
      expect((await otherDone).size).toBe(80)
      // 60 + 60 bytes: each within the limit, together beyond it.
      bodies[0]?.write(Buffer.alloc(60))
      await new Promise((resolve) => setImmediate(resolve))
      bodies[1]?.end(Buffer.alloc(60))
      bodies[0]?.end()
      const results = await Promise.allSettled(pending)
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
      const failure = results.find((r) => r.status === 'rejected')
      expect((failure as PromiseRejectedResult).reason).toBeInstanceOf(UploadTooLargeError)
      // Everything is released: two more uploads fit again.
      const again = new PassThrough()
      const done = store.receive('ann', 'd.json', again)
      again.end(Buffer.alloc(100))
      expect((await done).size).toBe(100)
      // The partial file of the refused upload is gone (ann's and ben's uploads remain).
      expect((await readdir(store.dir)).length).toBe(3)
    } finally {
      await store.close()
      await rm(data, { recursive: true, force: true })
    }
  })
})
