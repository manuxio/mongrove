import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GridFSBucket, type Db } from 'mongodb'
import type { GridFsTransferProgress } from '@shared/types/gridfs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { GridFsService } from './gridfs-service'
import { TransferRegistry, downloadToPaths, uniquePath, uploadFromPaths } from './transfers'

let env: TestServer
let db: Db
let service: GridFsService
let dir: string
let bucketName: string
let counter = 0

const ref = (): { connectionId: string; database: string; bucket: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: 'transfers',
  bucket: bucketName
})

async function store(filename: string, data: Buffer): Promise<unknown> {
  const upload = new GridFSBucket(db, { bucketName }).openUploadStream(filename, {
    chunkSizeBytes: 1024
  })
  await new Promise<void>((resolve, reject) => {
    upload.once('finish', () => resolve())
    upload.once('error', reject)
    upload.end(data)
  })
  return upload.id
}

beforeAll(async () => {
  env = await startTestServer()
  db = env.client.db('transfers')
  service = new GridFsService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(async () => {
  bucketName = `t${++counter}`
  dir = await mkdtemp(join(tmpdir(), 'mongrove-gridfs-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('uniquePath', () => {
  it('keeps the last segment of the name and avoids existing files', async () => {
    await writeFile(join(dir, 'a.wav'), '')
    const taken = new Set<string>()
    expect(await uniquePath(dir, '../x/a.wav', taken)).toBe(join(dir, 'a (1).wav'))
    expect(await uniquePath(dir, 'a.wav', taken)).toBe(join(dir, 'a (2).wav'))
    expect(await uniquePath(dir, 'b', taken)).toBe(join(dir, 'b'))
  })
})

describe('downloadToPaths', () => {
  it('writes each file with progress events', async () => {
    const data = Buffer.alloc(5000, 7)
    const id = await store('one.bin', data)
    const other = await store('two.txt', Buffer.from('hi'))
    const progress: Omit<GridFsTransferProgress, 'transferId'>[] = []
    const files = [
      { file: await service.requireFile(ref(), id), path: join(dir, 'one.bin') },
      { file: await service.requireFile(ref(), other), path: join(dir, 'two.txt') }
    ]
    const result = await downloadToPaths(service, ref(), files, {
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p)
    })
    expect(result).toEqual({ status: 'done', files: 2, bytes: 5002 })
    expect(await readFile(join(dir, 'one.bin'))).toEqual(data)
    expect(await readFile(join(dir, 'two.txt'), 'utf8')).toBe('hi')
    expect(progress[0]).toMatchObject({ fileIndex: 0, fileCount: 2, bytes: 0, totalBytes: 5000 })
    expect(progress.at(-1)).toMatchObject({
      fileIndex: 1,
      bytes: 2,
      totalBytes: 2,
      filename: 'two.txt'
    })
  })

  it('stops when cancelled and removes the partial file', async () => {
    const id = await store('big.bin', Buffer.alloc(200 * 1024, 1))
    const controller = new AbortController()
    const result = await downloadToPaths(
      service,
      ref(),
      [{ file: await service.requireFile(ref(), id), path: join(dir, 'big.bin') }],
      {
        signal: controller.signal,
        onProgress: (p) => {
          if (p.bytes > 0) controller.abort(new Error('stop'))
        },
        now: (() => {
          let t = 0
          return () => (t += 1000)
        })()
      }
    )
    expect(result.status).toBe('cancelled')
    expect(await readdir(dir)).toEqual([])
  })
})

describe('uploadFromPaths', () => {
  it('uploads files with their name and guessed type', async () => {
    await writeFile(join(dir, 'song.mp3'), Buffer.alloc(3000, 3))
    await writeFile(join(dir, 'notes.txt'), 'text')
    const result = await uploadFromPaths(
      service,
      ref(),
      [join(dir, 'song.mp3'), join(dir, 'notes.txt')],
      { signal: new AbortController().signal }
    )
    expect(result).toEqual({ status: 'done', files: 2, bytes: 3004 })
    const docs = await db
      .collection<{ filename: string; length: number; metadata?: { contentType?: string } }>(
        `${bucketName}.files`
      )
      .find()
      .sort({ filename: 1 })
      .toArray()
    expect(docs.map((d) => [d.filename, d.metadata?.contentType, d.length])).toEqual([
      ['notes.txt', 'text/plain', 4],
      ['song.mp3', 'audio/mpeg', 3000]
    ])
  })

  it('is cancelled before starting when the signal is already aborted', async () => {
    await writeFile(join(dir, 'a.txt'), 'a')
    const controller = new AbortController()
    controller.abort()
    expect(
      await uploadFromPaths(service, ref(), [join(dir, 'a.txt')], { signal: controller.signal })
    ).toEqual({ status: 'cancelled', files: 0, bytes: 0 })
  })
})

describe('TransferRegistry', () => {
  it('cancels only the transfers of the same window', () => {
    const registry = new TransferRegistry()
    const mine = registry.start(1, 't')
    const other = registry.start(2, 't')
    expect(() => registry.start(1, 't')).toThrow()
    registry.cancel(1, 't')
    expect(mine.signal.aborted).toBe(true)
    expect(other.signal.aborted).toBe(false)
    registry.finish(1, 't')
    registry.cancel(1, 't')
    registry.cancelAll()
    expect(other.signal.aborted).toBe(true)
  })
})
