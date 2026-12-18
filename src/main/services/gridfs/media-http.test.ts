import { GridFSBucket, type Db } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { GridFsLinks } from './gridfs-links'
import { GridFsService } from './gridfs-service'
import { contentDisposition, fileResponse, parseRange, safeFileName } from './media-http'
import { handleMediaRequest } from './media-request'

describe('parseRange', () => {
  it('reads one bytes range (start-end, start-, -suffix)', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 100 }
    })
    expect(parseRange('bytes=900-', 1000)).toEqual({
      kind: 'partial',
      range: { start: 900, end: 1000 }
    })
    expect(parseRange('bytes=-100', 1000)).toEqual({
      kind: 'partial',
      range: { start: 900, end: 1000 }
    })
    expect(parseRange('bytes=990-5000', 1000)).toEqual({
      kind: 'partial',
      range: { start: 990, end: 1000 }
    })
    expect(parseRange('bytes=-5000', 1000)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 1000 }
    })
  })

  it('accepts spaces and ignores oversized headers', () => {
    expect(parseRange(' bytes = 0 - 9 ', 100)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 10 }
    })
    expect(parseRange(`bytes=${' '.repeat(5000)}x`, 100)).toEqual({ kind: 'full' })
  })

  it('refuses ranges outside the file', () => {
    expect(parseRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' })
  })

  it('ignores what it does not support (whole file)', () => {
    expect(parseRange(undefined, 10)).toEqual({ kind: 'full' })
    expect(parseRange('items=0-1', 10)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=0-1,4-5', 10)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=5-2', 10)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=-', 10)).toEqual({ kind: 'full' })
  })
})

describe('file names', () => {
  it('keeps only the last path segment, without control characters', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('C:\\temp\\a.wav')).toBe('a.wav')
    expect(safeFileName('a\r\nb.txt')).toBe('ab.txt')
    expect(safeFileName('..')).toBe('download')
    expect(safeFileName('')).toBe('download')
  })

  it('encodes Content-Disposition safely (ASCII fallback + UTF-8 name)', () => {
    expect(contentDisposition('attachment', 'rec "1"; x.wav')).toBe(
      `attachment; filename="rec _1__ x.wav"; filename*=UTF-8''rec%20%221%22%3B%20x.wav`
    )
    expect(contentDisposition('inline', 'città.mp3')).toBe(
      `inline; filename="citt_.mp3"; filename*=UTF-8''citt%C3%A0.mp3`
    )
  })
})

describe('fileResponse and the media protocol handler', () => {
  let env: TestServer
  let db: Db
  let service: GridFsService
  let wavId: unknown
  let htmlId: unknown
  const content = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))
  const ref = { connectionId: TEST_CONNECTION_ID, database: 'mediadb', bucket: 'fs' }

  async function store(filename: string, data: Buffer, contentType?: string): Promise<unknown> {
    const upload = new GridFSBucket(db).openUploadStream(filename, {
      chunkSizeBytes: 1024,
      ...(contentType ? { metadata: { contentType } } : {})
    })
    await new Promise<void>((resolve, reject) => {
      upload.once('finish', () => resolve())
      upload.once('error', reject)
      upload.end(data)
    })
    return upload.id
  }

  async function body(response: { body: NodeJS.ReadableStream | null }): Promise<Buffer> {
    if (!response.body) return Buffer.alloc(0)
    const chunks: Buffer[] = []
    for await (const chunk of response.body) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks)
  }

  beforeAll(async () => {
    env = await startTestServer()
    db = env.client.db('mediadb')
    service = new GridFsService(env.provider)
    wavId = await store('call.wav', content)
    htmlId = await store('page.html', Buffer.from('<script>alert(1)</script>'), 'text/html')
  })

  afterAll(async () => {
    await env.stop()
  })

  it('sends the whole file with its media type', async () => {
    const response = await fileResponse(
      service,
      { ...ref, fileId: wavId, kind: 'media' },
      { method: 'GET', range: null }
    )
    expect(response.status).toBe(200)
    expect(response.headers).toMatchObject({
      'Content-Type': 'audio/wav',
      'Content-Length': '5000',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff'
    })
    expect(response.headers['Content-Disposition']).toMatch(/^inline;/)
    expect(response.headers['Content-Security-Policy']).toMatch(/^sandbox;/)
    expect(await body(response)).toEqual(content)
  })

  it('sends a range with 206 and Content-Range', async () => {
    const response = await fileResponse(
      service,
      { ...ref, fileId: wavId, kind: 'media' },
      { method: 'GET', range: 'bytes=1000-2999' }
    )
    expect(response.status).toBe(206)
    expect(response.headers['Content-Range']).toBe('bytes 1000-2999/5000')
    expect(response.headers['Content-Length']).toBe('2000')
    expect(await body(response)).toEqual(content.subarray(1000, 3000))
  })

  it('answers 416 outside the file, 404 for a missing file, no body for HEAD', async () => {
    const outside = await fileResponse(
      service,
      { ...ref, fileId: wavId, kind: 'media' },
      { method: 'GET', range: 'bytes=6000-' }
    )
    expect(outside.status).toBe(416)
    expect(outside.headers['Content-Range']).toBe('bytes */5000')
    const missing = await fileResponse(
      service,
      { ...ref, fileId: 'nope', kind: 'media' },
      { method: 'GET', range: null }
    )
    expect(missing.status).toBe(404)
    const head = await fileResponse(
      service,
      { ...ref, fileId: wavId, kind: 'media' },
      { method: 'HEAD', range: null }
    )
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
  })

  it('never serves other types inline; downloads are attachments', async () => {
    const media = await fileResponse(
      service,
      { ...ref, fileId: htmlId, kind: 'media' },
      { method: 'GET', range: null }
    )
    expect(media.headers['Content-Type']).toBe('application/octet-stream')
    const download = await fileResponse(
      service,
      { ...ref, fileId: wavId, kind: 'download' },
      { method: 'GET', range: null }
    )
    expect(download.headers['Content-Type']).toBe('application/octet-stream')
    expect(download.headers['Content-Disposition']).toBe(
      `attachment; filename="call.wav"; filename*=UTF-8''call.wav`
    )
    await body(media)
    await body(download)
  })

  it('serves mongrove-media://file/<token> for live media links only', async () => {
    const links = new GridFsLinks()
    const token = links.create({ ...ref, kind: 'media', fileId: wavId, owner: 'desktop' })
    const ok = await handleMediaRequest(
      new Request(`mongrove-media://file/${token}`, { headers: { range: 'bytes=0-9' } }),
      links,
      service
    )
    expect(ok.status).toBe(206)
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(content.subarray(0, 10))
    const unknown = await handleMediaRequest(
      new Request(`mongrove-media://file/${'a'.repeat(43)}`),
      links,
      service
    )
    expect(unknown.status).toBe(404)
    const otherHost = await handleMediaRequest(
      new Request(`mongrove-media://other/${token}`),
      links,
      service
    )
    expect(otherHost.status).toBe(404)
    const post = await handleMediaRequest(
      new Request(`mongrove-media://file/${token}`, { method: 'POST', body: 'x' }),
      links,
      service
    )
    expect(post.status).toBe(405)
    const upload = links.create({ ...ref, kind: 'upload', fileId: null, owner: 'desktop' })
    const asMedia = await handleMediaRequest(
      new Request(`mongrove-media://file/${upload}`),
      links,
      service
    )
    expect(asMedia.status).toBe(404)
  })

  it('answers 503 when the connection is closed', async () => {
    const links = new GridFsLinks()
    const token = links.create({
      ...ref,
      connectionId: 'closed',
      kind: 'media',
      fileId: wavId,
      owner: 'desktop'
    })
    const response = await handleMediaRequest(
      new Request(`mongrove-media://file/${token}`),
      links,
      service,
      () => undefined
    )
    expect(response.status).toBe(503)
  })
})
