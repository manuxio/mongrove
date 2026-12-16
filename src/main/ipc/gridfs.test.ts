import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GridFSBucket } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import type { GridFsTransferProgress } from '@shared/types/gridfs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GridFsLinks } from '../services/gridfs/gridfs-links'
import { GridFsService } from '../services/gridfs/gridfs-service'
import { TransferRegistry } from '../services/gridfs/transfers'
import {
  startTestServer,
  TEST_CONNECTION_ID,
  type TestServer
} from '../services/query/test-support'
import {
  registerGridFsDesktopIpc,
  validateGridFsDeleteRequest,
  validateGridFsLinkRequest,
  validateGridFsListRequest,
  validateGridFsUploadLinkRequest
} from './gridfs'
import type { InvokeEventLike, IpcRegistrar } from './handler'

const bucket = { connectionId: 'c', database: 'db', bucket: 'fs' }
const filter = { filename: '', filenameMode: 'contains', query: '', uploadedWithinDays: null }

describe('GridFS request validators', () => {
  it('accepts a list request and refuses bad sorts, modes and page sizes', () => {
    const list = {
      ...bucket,
      filter,
      sort: { field: 'filename', direction: 1 },
      page: 0,
      pageSize: 50
    }
    expect(validateGridFsListRequest(list)).toEqual(list)
    for (const bad of [
      { ...list, sort: { field: 'md5', direction: 1 } },
      { ...list, sort: { field: 'filename', direction: 0 } },
      { ...list, filter: { ...filter, filenameMode: 'glob' } },
      { ...list, filter: { ...filter, uploadedWithinDays: 0 } },
      { ...list, pageSize: 100_000 },
      { ...list, page: -1 },
      { ...list, bucket: '' }
    ]) {
      expect(() => validateGridFsListRequest(bad)).toThrow()
    }
  })

  it('checks link purposes, id lists and upload sizes', () => {
    expect(() =>
      validateGridFsLinkRequest({ ...bucket, fileId: { $oid: 'x' }, purpose: 'exec' })
    ).toThrow()
    expect(() => validateGridFsLinkRequest({ ...bucket, purpose: 'media' })).toThrow()
    expect(() => validateGridFsDeleteRequest({ ...bucket, fileIds: [] })).toThrow()
    expect(() =>
      validateGridFsDeleteRequest({ ...bucket, fileIds: Array.from({ length: 1001 }, () => 1) })
    ).toThrow()
    expect(validateGridFsDeleteRequest({ ...bucket, fileIds: [1], confirmName: 'fs' })).toEqual({
      ...bucket,
      fileIds: [1],
      confirmName: 'fs'
    })
    expect(() =>
      validateGridFsUploadLinkRequest({ ...bucket, filename: 'a', contentType: '', size: -1 })
    ).toThrow()
  })
})

type Handler = (request: unknown, event: InvokeEventLike) => unknown

class FakeRegistrar implements IpcRegistrar {
  readonly handlers = new Map<string, { handler: Handler; validate: (raw: unknown) => unknown }>()
  handle<C extends InvokeChannel>(
    channel: C,
    handler: (request: never, event: InvokeEventLike) => unknown,
    validate: (raw: unknown) => unknown
  ): void {
    this.handlers.set(channel, { handler: handler as Handler, validate })
  }
  async invoke(channel: string, request: unknown, sender = 1): Promise<unknown> {
    const entry = this.handlers.get(channel)
    if (!entry) throw new Error(`no handler for ${channel}`)
    return await entry.handler(entry.validate(request), {
      senderFrame: null,
      sender: { id: sender }
    })
  }
}

describe('desktop GridFS handlers', () => {
  let env: TestServer
  let dir: string
  let fileId: unknown
  const registrar = new FakeRegistrar()
  const links = new GridFsLinks()
  const progress: GridFsTransferProgress[] = []
  const dialogs = {
    save: null as string | null,
    folder: null as string | null,
    open: [] as string[]
  }
  const ref = { connectionId: TEST_CONNECTION_ID, database: 'ipc', bucket: 'fs' }

  beforeAll(async () => {
    env = await startTestServer()
    dir = await mkdtemp(join(tmpdir(), 'mongrove-gridfs-ipc-'))
    const upload = new GridFSBucket(env.client.db('ipc')).openUploadStream('../evil/a.txt')
    await new Promise<void>((resolve, reject) => {
      upload.once('finish', () => resolve())
      upload.once('error', reject)
      upload.end(Buffer.from('hello'))
    })
    fileId = upload.id
    registerGridFsDesktopIpc(registrar, {
      service: new GridFsService(env.provider),
      links,
      dialogs: {
        saveFile: () => Promise.resolve(dialogs.save),
        chooseFolder: () => Promise.resolve(dialogs.folder),
        openFiles: () => Promise.resolve(dialogs.open)
      },
      transfers: new TransferRegistry(),
      mediaUrl: (token) => `mongrove-media://file/${token}`,
      emit: (_sender, p) => progress.push(p)
    })
  })

  afterAll(async () => {
    await env.stop()
    await rm(dir, { recursive: true, force: true })
  })

  it('creates media links only (downloads go through main)', async () => {
    const link = (await registrar.invoke(IPC.gridfs.createLink, {
      ...ref,
      fileId: toIpc(fileId),
      purpose: 'media'
    })) as { url: string }
    expect(link.url).toMatch(/^mongrove-media:\/\/file\/[A-Za-z0-9_-]{43}$/)
    expect(links.size).toBe(1)
    await expect(
      registrar.invoke(IPC.gridfs.createLink, {
        ...ref,
        fileId: toIpc(fileId),
        purpose: 'download'
      })
    ).rejects.toMatchObject({ code: 'errors:gridfs.notAvailable' })
    await expect(
      registrar.invoke(IPC.gridfs.createUploadLink, {
        ...ref,
        filename: 'a',
        contentType: '',
        size: 1
      })
    ).rejects.toMatchObject({ code: 'errors:gridfs.notAvailable' })
  })

  it('saves into the folder with a safe name, or reports a dismissed dialog', async () => {
    const request = { ...ref, transferId: 't1', fileIds: [toIpc(fileId)] }
    dialogs.save = null
    expect(await registrar.invoke(IPC.gridfs.download, request)).toEqual({
      status: 'dismissed',
      files: 0,
      bytes: 0
    })
    dialogs.folder = dir
    const twice = { ...request, fileIds: [toIpc(fileId), toIpc(fileId)] }
    expect(await registrar.invoke(IPC.gridfs.download, twice)).toEqual({
      status: 'done',
      files: 2,
      bytes: 10
    })
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('hello')
    expect(await readFile(join(dir, 'a (1).txt'), 'utf8')).toBe('hello')
    expect(progress.every((p) => p.transferId === 't1')).toBe(true)
  })

  it('uploads the files chosen in the open dialog', async () => {
    const path = join(dir, 'up.json')
    await writeFile(path, '{"a":1}')
    dialogs.open = [path]
    expect(await registrar.invoke(IPC.gridfs.upload, { ...ref, transferId: 't2' })).toEqual({
      status: 'done',
      files: 1,
      bytes: 7
    })
    const stored = await env.client
      .db('ipc')
      .collection('fs.files')
      .findOne({ filename: 'up.json' })
    expect(stored).toMatchObject({ length: 7, metadata: { contentType: 'application/json' } })
  })
})
