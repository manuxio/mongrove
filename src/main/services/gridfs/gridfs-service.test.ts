import { Readable } from 'node:stream'
import { GridFSBucket, Int32, ObjectId, type Db } from 'mongodb'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import {
  GRIDFS_ERROR_CODES,
  GRIDFS_TEXT_PREVIEW_BYTES,
  type GridFsFilter,
  type GridFsListRequest
} from '@shared/types/gridfs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { buildFilter, escapeRegex, GridFsService } from './gridfs-service'

const DB = 'gridfsdb'

let env: TestServer
let db: Db
let service: GridFsService
let bucketName: string
let counter = 0

const ref = (): { connectionId: string; database: string; bucket: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: DB,
  bucket: bucketName
})

const NO_FILTER: GridFsFilter = {
  filename: '',
  filenameMode: 'contains',
  query: '',
  uploadedWithinDays: null
}

function listRequest(overrides: Partial<GridFsListRequest> = {}): GridFsListRequest {
  return {
    ...ref(),
    filter: NO_FILTER,
    sort: { field: 'filename', direction: 1 },
    page: 0,
    pageSize: 10,
    ...overrides
  }
}

/** Stores a file with the driver, as another application would. */
async function store(
  filename: string,
  content: Buffer | string,
  options: { metadata?: Record<string, unknown>; id?: unknown; chunkSizeBytes?: number } = {}
): Promise<unknown> {
  const bucket = new GridFSBucket(db, { bucketName })
  const upload = bucket.openUploadStream(filename, {
    ...(options.metadata ? { metadata: options.metadata } : {}),
    ...(options.id !== undefined ? { id: options.id as ObjectId } : {}),
    ...(options.chunkSizeBytes ? { chunkSizeBytes: options.chunkSizeBytes } : {})
  })
  await new Promise<void>((resolve, reject) => {
    upload.once('finish', () => resolve())
    upload.once('error', reject)
    upload.end(typeof content === 'string' ? Buffer.from(content) : content)
  })
  return upload.id
}

async function read(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

function setTypedConfirmation(on: boolean): void {
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  env = await startTestServer()
  db = env.client.db(DB)
  service = new GridFsService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(() => {
  bucketName = `b${++counter}`
  setTypedConfirmation(false)
})

describe('buildFilter', () => {
  const now = new Date('2026-12-16T12:00:00Z')

  it('is empty without conditions', () => {
    expect(buildFilter(NO_FILTER, now)).toEqual({})
  })

  it('escapes "contains" searches and makes them case-insensitive', () => {
    expect(buildFilter({ ...NO_FILTER, filename: 'a.b(1)' }, now)).toEqual({
      filename: { $regex: 'a\\.b\\(1\\)', $options: 'i' }
    })
    expect(escapeRegex('x*y?[z]')).toBe('x\\*y\\?\\[z\\]')
  })

  it('combines filename, shell query and upload date with $and', () => {
    const filter = buildFilter(
      {
        filename: '^c-',
        filenameMode: 'regex',
        query: '{ "metadata.customerId": 20117 }',
        uploadedWithinDays: 7
      },
      now
    )
    expect(filter).toEqual({
      $and: [
        { filename: { $regex: '^c-' } },
        { 'metadata.customerId': 20117 },
        { uploadDate: { $gte: new Date('2026-12-09T12:00:00Z') } }
      ]
    })
  })

  it('reports shell syntax errors with their code', () => {
    expect(() => buildFilter({ ...NO_FILTER, query: '{ a: ' }, now)).toThrow(
      expect.objectContaining({ code: QUERY_ERROR_CODES.syntax })
    )
  })
})

describe('GridFsService.list / count / stats', () => {
  beforeEach(async () => {
    await store('alpha.wav', Buffer.alloc(300), {
      metadata: { customerId: 1, contentType: 'audio/wav' }
    })
    await store('Beta.txt', 'hello', { metadata: { customerId: 2 } })
    await store('gamma.json', '{"a":1}', { metadata: { customerId: 1 } })
  })

  it('lists file documents with their BSON types, sorted and paginated', async () => {
    const first = await service.list(listRequest({ pageSize: 2 }))
    const files = fromIpc<Record<string, unknown>[]>(first.files)
    expect(files.map((f) => f['filename'])).toEqual(['Beta.txt', 'alpha.wav'])
    expect(first.hasMore).toBe(true)
    expect(first.firstIndex).toBe(0)
    expect(files[0]?.['uploadDate']).toBeInstanceOf(Date)
    // The renderer's copy of `bson` decodes it: compare by BSON type, not by class.
    expect((files[0]?.['_id'] as { _bsontype?: string })._bsontype).toBe('ObjectId')
    const second = await service.list(listRequest({ pageSize: 2, page: 1 }))
    expect(fromIpc<{ filename: string }[]>(second.files).map((f) => f.filename)).toEqual([
      'gamma.json'
    ])
    expect(second.hasMore).toBe(false)
    expect(second.firstIndex).toBe(2)
  })

  it('sorts by size descending', async () => {
    const result = await service.list(listRequest({ sort: { field: 'length', direction: -1 } }))
    expect(fromIpc<{ filename: string }[]>(result.files).map((f) => f.filename)).toEqual([
      'alpha.wav',
      'gamma.json',
      'Beta.txt'
    ])
  })

  it('searches by filename (contains, case-insensitive; regex as typed) and metadata', async () => {
    const names = async (filter: GridFsFilter): Promise<string[]> =>
      fromIpc<{ filename: string }[]>((await service.list(listRequest({ filter }))).files).map(
        (f) => f.filename
      )
    expect(await names({ ...NO_FILTER, filename: 'BETA' })).toEqual(['Beta.txt'])
    expect(await names({ ...NO_FILTER, filename: '^[ab]', filenameMode: 'regex' })).toEqual([
      'alpha.wav'
    ])
    expect(await names({ ...NO_FILTER, query: '{ "metadata.customerId": 1 }' })).toEqual([
      'alpha.wav',
      'gamma.json'
    ])
    expect(await names({ ...NO_FILTER, uploadedWithinDays: 1 })).toHaveLength(3)
    expect(
      (
        await service.count({
          ...ref(),
          filter: { ...NO_FILTER, query: '{ "metadata.customerId": 1 }' }
        })
      ).count
    ).toBe(2)
  })

  it('reports an invalid regular expression as a server error', async () => {
    await expect(
      service.list(listRequest({ filter: { ...NO_FILTER, filename: '(', filenameMode: 'regex' } }))
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.server })
  })

  it('computes the number of files and their total size', async () => {
    expect(await service.stats(ref())).toEqual({ files: 3, totalBytes: 300 + 5 + 7 })
    expect(await service.stats({ ...ref(), bucket: 'empty' })).toEqual({ files: 0, totalBytes: 0 })
  })

  it('needs an open connection', async () => {
    await expect(service.stats({ ...ref(), connectionId: 'other' })).rejects.toMatchObject({
      code: 'errors:connection.notConnected'
    })
  })
})

describe('GridFsService.previewText', () => {
  it('reads text files', async () => {
    const id = await store('note.txt', 'ciao è', { id: new Int32(7) })
    expect(await service.previewText({ ...ref(), fileId: toIpc(id) })).toEqual({
      text: 'ciao è',
      truncated: false,
      binary: false
    })
  })

  it('reads at most the preview size of large files', async () => {
    const id = await store('big.log', Buffer.alloc(GRIDFS_TEXT_PREVIEW_BYTES + 10, 'a'), {
      chunkSizeBytes: 64 * 1024
    })
    const preview = await service.previewText({ ...ref(), fileId: toIpc(id) })
    expect(preview.truncated).toBe(true)
    expect(preview.text).toHaveLength(GRIDFS_TEXT_PREVIEW_BYTES)
  })

  it('detects binary files', async () => {
    const id = await store('x.bin', Buffer.from([1, 0, 2]))
    expect(await service.previewText({ ...ref(), fileId: toIpc(id) })).toMatchObject({
      binary: true
    })
  })

  it('fails for a missing file', async () => {
    await expect(
      service.previewText({ ...ref(), fileId: toIpc(new ObjectId()) })
    ).rejects.toMatchObject({ code: GRIDFS_ERROR_CODES.fileNotFound })
  })
})

describe('GridFsService.openRange', () => {
  it('streams byte ranges across chunk boundaries', async () => {
    const content = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))
    const id = await store('r.bin', content, { chunkSizeBytes: 64 })
    const file = await service.requireFile(ref(), id)
    expect(file.length).toBe(1000)
    expect(await read(service.openRange(ref(), file, 0, 1000))).toEqual(content)
    expect(await read(service.openRange(ref(), file, 100, 300))).toEqual(content.subarray(100, 300))
    expect(await read(service.openRange(ref(), file, 999, 1000))).toEqual(content.subarray(999))
    expect(await read(service.openRange(ref(), file, 5, 5))).toEqual(Buffer.alloc(0))
  })
})

describe('GridFsService.upload', () => {
  it('stores the content with metadata.contentType', async () => {
    const result = await service.upload(
      ref(),
      'u.txt',
      Readable.from([Buffer.from('abc'), Buffer.from('def')]),
      {
        contentType: 'text/plain'
      }
    )
    expect(result.bytes).toBe(6)
    const file = await service.requireFile(ref(), result.id)
    expect(file.document['metadata']).toEqual({ contentType: 'text/plain' })
    expect((await read(service.openRange(ref(), file, 0, 6))).toString()).toBe('abcdef')
  })

  it('refuses files above the limit and removes the written chunks', async () => {
    await expect(
      service.upload(
        ref(),
        'big.bin',
        Readable.from([Buffer.alloc(300 * 1024), Buffer.alloc(300 * 1024)]),
        {
          maxBytes: 400 * 1024
        }
      )
    ).rejects.toMatchObject({ code: GRIDFS_ERROR_CODES.tooLarge })
    expect(await db.collection(`${bucketName}.files`).countDocuments()).toBe(0)
    expect(await db.collection(`${bucketName}.chunks`).countDocuments()).toBe(0)
  })

  it('stops when aborted and removes the written chunks', async () => {
    const controller = new AbortController()
    async function* slow(): AsyncGenerator<Buffer> {
      yield Buffer.alloc(300 * 1024)
      // Let the first chunks reach the server before aborting.
      await new Promise((resolve) => setTimeout(resolve, 20))
      controller.abort(new Error('stop'))
      yield Buffer.alloc(10)
    }
    await expect(
      service.upload(ref(), 'stop.bin', Readable.from(slow()), { signal: controller.signal })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    expect(await db.collection(`${bucketName}.files`).countDocuments()).toBe(0)
    expect(await db.collection(`${bucketName}.chunks`).countDocuments()).toBe(0)
  })

  it('needs a file name', async () => {
    await expect(service.upload(ref(), '', Readable.from([]))).rejects.toMatchObject({
      code: GRIDFS_ERROR_CODES.filenameRequired
    })
  })
})

describe('GridFsService.delete / rename', () => {
  it('deletes files and chunks, counting missing ids', async () => {
    const a = await store('a.txt', 'a')
    const b = await store('b.txt', 'b', { id: 'string-id' })
    const result = await service.delete({
      ...ref(),
      fileIds: [toIpc(a), toIpc(b), toIpc(new ObjectId())]
    })
    expect(result).toEqual({ deleted: 2, missing: 1 })
    expect(await db.collection(`${bucketName}.files`).countDocuments()).toBe(0)
    expect(await db.collection(`${bucketName}.chunks`).countDocuments()).toBe(0)
  })

  it('requires the bucket name on connections with typed confirmation', async () => {
    const id = await store('a.txt', 'a')
    setTypedConfirmation(true)
    await expect(service.delete({ ...ref(), fileIds: [toIpc(id)] })).rejects.toMatchObject({
      code: GRIDFS_ERROR_CODES.confirmationRequired
    })
    await expect(
      service.delete({ ...ref(), fileIds: [toIpc(id)], confirmName: 'wrong' })
    ).rejects.toMatchObject({ code: GRIDFS_ERROR_CODES.confirmationRequired })
    expect(
      await service.delete({ ...ref(), fileIds: [toIpc(id)], confirmName: bucketName })
    ).toEqual({ deleted: 1, missing: 0 })
  })

  it('renames a file', async () => {
    const id = await store('old.txt', 'x')
    await service.rename({ ...ref(), fileId: toIpc(id), filename: 'new.txt' })
    expect((await service.requireFile(ref(), id)).filename).toBe('new.txt')
    await expect(
      service.rename({ ...ref(), fileId: toIpc(new ObjectId()), filename: 'n' })
    ).rejects.toMatchObject({ code: GRIDFS_ERROR_CODES.fileNotFound })
    await expect(
      service.rename({ ...ref(), fileId: toIpc(id), filename: '  ' })
    ).rejects.toMatchObject({ code: GRIDFS_ERROR_CODES.filenameRequired })
  })
})
