import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import {
  IPC,
  type InvokeChannel,
  type InvokeRequest,
  type InvokeResponse
} from '@shared/ipc-contract'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { ConnectionTransferService } from '../services/connections/connection-transfer'
import { fakeEncryptor } from '../services/secrets/fake-encryptor'
import { createConnectionOps } from './connections'
import {
  registerConnectionTransferIpc,
  validateExportRequest,
  validateImportApplyRequest,
  validateImportOpenFileRequest,
  validateImportPreviewRequest,
  type TransferFileAccess
} from './connection-transfer'
import type { InvokeHandler, IpcRegistrar, RequestValidator } from './handler'

type AnyHandler = (request: unknown) => unknown

function fakeRegistrar(): IpcRegistrar & {
  call<C extends InvokeChannel>(channel: C, raw: unknown): Promise<InvokeResponse<C>>
} {
  const handlers = new Map<string, { handler: AnyHandler; validate: (raw: unknown) => unknown }>()
  return {
    handle<C extends InvokeChannel>(
      channel: C,
      handler: InvokeHandler<C>,
      validate: RequestValidator<C>
    ) {
      handlers.set(channel, {
        handler: (request) =>
          handler(request as InvokeRequest<C>, { senderFrame: { url: 'file:///x' } }),
        validate
      })
    },
    async call<C extends InvokeChannel>(channel: C, raw: unknown) {
      const entry = handlers.get(channel)
      if (!entry) throw new Error(`no handler for ${channel}`)
      return (await entry.handler(entry.validate(raw))) as InvokeResponse<C>
    }
  }
}

describe('connectionTransfer validators', () => {
  it('validates the open-file request', () => {
    expect(validateImportOpenFileRequest(undefined)).toEqual({ format: 'auto' })
    expect(validateImportOpenFileRequest({ format: 'studio3t' })).toEqual({ format: 'studio3t' })
    expect(() => validateImportOpenFileRequest({ format: 'csv' })).toThrow()
  })

  it('validates previews: text, size, format and a display-only file name', () => {
    expect(
      validateImportPreviewRequest({ text: 'x', fileName: 'C:\\Users\\me\\list.txt' })
    ).toEqual({ text: 'x', format: 'auto', fileName: 'list.txt' })
    expect(() => validateImportPreviewRequest({ text: 1 })).toThrow()
    expect(() => validateImportPreviewRequest({ text: 'x'.repeat(1024 * 1024 + 1) })).toThrow(
      expect.objectContaining({ code: 'errors:transfer.tooLarge' }) as Error
    )
    expect(() => validateImportPreviewRequest({ text: 'x', fileName: 'a'.repeat(300) })).toThrow()
    expect(() => validateImportPreviewRequest(['x'])).toThrow()
  })

  it('validates apply requests', () => {
    expect(
      validateImportApplyRequest({ previewId: 'p', items: [{ index: 0, action: 'rename' }] })
    ).toEqual({ previewId: 'p', items: [{ index: 0, action: 'rename' }] })
    expect(() => validateImportApplyRequest({ previewId: '', items: [] })).toThrow()
    expect(() =>
      validateImportApplyRequest({ previewId: 'p', items: [{ index: 0, action: 'delete' }] })
    ).toThrow()
    expect(() =>
      validateImportApplyRequest({ previewId: 'p', items: [{ index: -1, action: 'import' }] })
    ).toThrow()
    expect(() =>
      validateImportApplyRequest({
        previewId: 'p',
        items: [
          { index: 1, action: 'import' },
          { index: 1, action: 'rename' }
        ]
      })
    ).toThrow()
  })

  it('validates export requests', () => {
    expect(validateExportRequest({ connectionIds: ['a', 'a'], format: 'uriList' })).toEqual({
      connectionIds: ['a'],
      format: 'uriList',
      includeCredentials: false
    })
    expect(() => validateExportRequest({ connectionIds: [], format: 'mongrove' })).toThrow()
    expect(() => validateExportRequest({ connectionIds: ['a'], format: 'csv' })).toThrow()
    expect(() =>
      validateExportRequest({ connectionIds: ['a'], format: 'mongrove', includeCredentials: 'yes' })
    ).toThrow()
  })
})

describe('desktop connectionTransfer handlers', () => {
  let dir: string
  let services: ConnectionServices
  let registrar: ReturnType<typeof fakeRegistrar>
  let files: TransferFileAccess & { written: { path: string; content: string; private: boolean }[] }
  let chosen: string | null
  let content: string
  let size: number

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-transfer-ipc-'))
    services = await createConnectionServices(dir, fakeEncryptor())
    chosen = '/home/me/connections.txt'
    content = '# Local\nmongodb://localhost:27017'
    size = content.length
    const written: { path: string; content: string; private: boolean }[] = []
    files = {
      written,
      chooseImportFile: () => Promise.resolve(chosen),
      chooseExportFile: (name) => Promise.resolve(chosen === null ? null : `/out/${name}`),
      size: () => Promise.resolve(size),
      readText: () => Promise.resolve(content),
      writeText: (path, text, privateFile) => {
        written.push({ path, content: text, private: privateFile })
        return Promise.resolve()
      }
    }
    registrar = fakeRegistrar()
    const ops = createConnectionOps(services)
    registerConnectionTransferIpc(registrar, {
      service: new ConnectionTransferService({
        store: services.store,
        secrets: services.secrets,
        save: ops.save,
        files: { mode: 'paths' }
      }),
      files
    })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('opens a file, previews it and imports it', async () => {
    const preview = await registrar.call(IPC.connectionTransfer.openImportFile, {})
    expect(preview?.fileName).toBe('connections.txt')
    expect(preview?.items[0]?.config.name).toBe('Local')
    const result = await registrar.call(IPC.connectionTransfer.apply, {
      previewId: preview?.previewId,
      items: [{ index: 0, action: 'import' }]
    })
    expect(result.imported).toBe(1)
    expect(services.store.list().map((c) => c.name)).toEqual(['Local'])
  })

  it('returns null when the dialog is cancelled and refuses large files', async () => {
    chosen = null
    expect(await registrar.call(IPC.connectionTransfer.openImportFile, {})).toBeNull()
    chosen = '/big.json'
    size = 2 * 1024 * 1024
    await expect(registrar.call(IPC.connectionTransfer.openImportFile, {})).rejects.toMatchObject({
      code: 'errors:transfer.tooLarge'
    })
  })

  it('writes exports where the user chose; private file mode only with passwords', async () => {
    const config = { ...newConnectionConfig('a', new Date()), name: 'A' }
    await services.store.save(config)
    const saved = await registrar.call(IPC.connectionTransfer.export, {
      connectionIds: ['a'],
      format: 'mongrove'
    })
    expect(saved).toMatchObject({ status: 'saved', count: 1 })
    expect(files.written[0]?.private).toBe(false)
    await registrar.call(IPC.connectionTransfer.export, {
      connectionIds: ['a'],
      format: 'uriList',
      includeCredentials: true
    })
    expect(files.written[1]?.private).toBe(true)
    chosen = null
    expect(
      await registrar.call(IPC.connectionTransfer.export, {
        connectionIds: ['a'],
        format: 'mongrove'
      })
    ).toEqual({ status: 'cancelled' })
  })
})
