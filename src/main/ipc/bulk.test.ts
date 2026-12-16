import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { BulkService } from '../services/bulk/bulk-service'
import {
  registerBulkIpc,
  validateBulkCancelRequest,
  validateBulkDeleteRequest,
  validateBulkPreviewRequest,
  validateBulkUpdateRequest
} from './bulk'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'

const ref = { connectionId: 'c', database: 'd', collection: 'x', operationId: 'op' }

describe('bulk request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    expect(
      validateBulkPreviewRequest({
        ...ref,
        kind: 'update',
        filter: '{}',
        update: '{ $set: { a: 1 } }',
        sampleSize: 3,
        maxTimeMS: 0,
        extra: 1
      })
    ).toEqual({
      ...ref,
      kind: 'update',
      filter: '{}',
      update: '{ $set: { a: 1 } }',
      sampleSize: 3,
      maxTimeMS: 0
    })
    // The update text is ignored for deletes.
    expect(validateBulkPreviewRequest({ ...ref, kind: 'delete', filter: '', update: 5 })).toEqual({
      ...ref,
      kind: 'delete',
      filter: ''
    })
    expect(
      validateBulkUpdateRequest({ ...ref, filter: '{}', update: '{}', confirmName: 'x' })
    ).toEqual({ ...ref, filter: '{}', update: '{}', confirmName: 'x' })
    expect(validateBulkDeleteRequest({ ...ref, filter: '{}' })).toEqual({ ...ref, filter: '{}' })
    expect(validateBulkCancelRequest({ operationId: 'op' })).toEqual({ operationId: 'op' })
  })

  it('rejects wrong shapes', () => {
    const bad: [(raw: unknown) => unknown, unknown][] = [
      [validateBulkPreviewRequest, { ...ref, kind: 'drop', filter: '{}' }],
      [validateBulkPreviewRequest, { ...ref, kind: 'update', filter: '{}' }],
      [validateBulkPreviewRequest, { ...ref, kind: 'delete', filter: '{}', sampleSize: 0 }],
      [validateBulkPreviewRequest, { ...ref, kind: 'delete', filter: '{}', sampleSize: 21 }],
      [validateBulkPreviewRequest, { ...ref, kind: 'delete', filter: '{}', maxTimeMS: -1 }],
      [validateBulkPreviewRequest, { ...ref, kind: 'delete', filter: {} }],
      [validateBulkUpdateRequest, { ...ref, filter: '{}' }],
      [validateBulkUpdateRequest, { ...ref, filter: '{}', update: '{}', confirmName: 1 }],
      [validateBulkDeleteRequest, { ...ref, operationId: '', filter: '{}' }],
      [validateBulkDeleteRequest, { ...ref, filter: 'x'.repeat(1_000_001) }],
      [validateBulkDeleteRequest, []],
      [validateBulkCancelRequest, {}]
    ]
    for (const [validate, raw] of bad) {
      expect(() => validate(raw)).toThrow(IpcRequestError)
    }
  })

  it('registers the four channels', () => {
    const channels: InvokeChannel[] = []
    const registrar: IpcRegistrar = { handle: (channel) => void channels.push(channel) }
    const service = { cancel: vi.fn() } as unknown as BulkService
    registerBulkIpc(registrar, service)
    expect(channels.sort()).toEqual(Object.values(IPC.bulk).sort())
  })
})
