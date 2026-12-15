import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { MAX_DOCUMENTS_PER_REQUEST } from '@shared/types/documents'
import { describe, expect, it, vi } from 'vitest'
import type { DocumentService } from '../services/documents/document-service'
import {
  registerDocumentsIpc,
  validateDeleteDocumentsRequest,
  validateInsertDocumentsRequest,
  validateReplaceDocumentsRequest
} from './documents'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'

const ref = { connectionId: 'c', database: 'd', collection: 'x' }
const doc = { _id: { $numberInt: '1' }, a: { $numberLong: '2' } }

describe('documents request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    expect(validateInsertDocumentsRequest({ ...ref, documents: [doc], extra: 1 })).toEqual({
      ...ref,
      documents: [doc]
    })
    expect(
      validateReplaceDocumentsRequest({
        ...ref,
        replacements: [{ original: doc, document: doc, extra: 1 }],
        force: true
      })
    ).toEqual({ ...ref, replacements: [{ original: doc, document: doc }], force: true })
    expect(validateDeleteDocumentsRequest({ ...ref, ids: [doc._id], confirmName: 'x' })).toEqual({
      ...ref,
      ids: [doc._id],
      confirmName: 'x'
    })
  })

  it('rejects wrong shapes and sizes', () => {
    const tooMany = Array.from({ length: MAX_DOCUMENTS_PER_REQUEST + 1 }, () => doc)
    for (const documents of [undefined, doc, [], [1], [[doc]], tooMany]) {
      expect(() => validateInsertDocumentsRequest({ ...ref, documents })).toThrow(IpcRequestError)
    }
    for (const replacements of [
      undefined,
      [],
      [doc],
      [{ original: doc }],
      [{ original: doc, document: [doc] }]
    ]) {
      expect(() => validateReplaceDocumentsRequest({ ...ref, replacements })).toThrow(
        IpcRequestError
      )
    }
    expect(() =>
      validateReplaceDocumentsRequest({
        ...ref,
        replacements: [{ original: doc, document: doc }],
        force: 'yes'
      })
    ).toThrow(IpcRequestError)
    for (const ids of [undefined, doc._id, [], tooMany]) {
      expect(() => validateDeleteDocumentsRequest({ ...ref, ids })).toThrow(IpcRequestError)
    }
    expect(() => validateDeleteDocumentsRequest({ ...ref, ids: [1], confirmName: 1 })).toThrow(
      IpcRequestError
    )
    expect(() => validateInsertDocumentsRequest({ documents: [doc] })).toThrow(IpcRequestError)
  })
})

describe('registerDocumentsIpc', () => {
  it('registers the three channels with the service', async () => {
    const handlers = new Map<InvokeChannel, (request: unknown) => unknown>()
    const registrar: IpcRegistrar = {
      handle: (channel, handler) => {
        handlers.set(channel, (request) => handler(request as never, { senderFrame: null }))
      }
    }
    const service = {
      insert: vi.fn().mockResolvedValue({ insertedIds: [] }),
      replace: vi.fn().mockResolvedValue({ results: [] }),
      delete: vi.fn().mockResolvedValue({ deletedCount: 0 })
    }
    registerDocumentsIpc(registrar, service as unknown as DocumentService)
    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.documents).sort())
    await handlers.get(IPC.documents.delete)?.({ ...ref, ids: [1] })
    expect(service.delete).toHaveBeenCalledWith({ ...ref, ids: [1] })
  })
})
