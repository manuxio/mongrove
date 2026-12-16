import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { BulkService } from '../services/bulk/bulk-service'
import {
  registerBulkIpc,
  validateBulkBackupRequest,
  validateBulkCancelRequest,
  validateBulkCountRequest,
  validateBulkDeleteRequest,
  validateBulkPreviewRequest,
  validateBulkProgressRequest,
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
      [validateBulkCancelRequest, {}],
      [validateBulkPreviewRequest, { ...ref, kind: 'delete', filter: '{}', sampleOrder: 'last' }],
      [validateBulkUpdateRequest, { ...ref, filter: '{}', update: '{}', batchSize: 0 }],
      [validateBulkUpdateRequest, { ...ref, filter: '{}', update: '{}', batchSize: 100_001 }],
      [validateBulkDeleteRequest, { ...ref, filter: '{}', batchSize: 1.5 }],
      [validateBulkDeleteRequest, { ...ref, filter: '{}', batchSize: '10' }],
      [validateBulkCountRequest, { ...ref }],
      [validateBulkCountRequest, { ...ref, filter: '{}', maxTimeMS: -1 }],
      [validateBulkProgressRequest, { operationId: '' }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', path: 5 }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', path: '' }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', path: 'x'.repeat(4097) }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', fileName: 'a/b.json' }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', fileName: 'a\\b.json' }],
      [validateBulkBackupRequest, { ...ref, filter: '{}', fileName: 'x'.repeat(256) }]
    ]
    for (const [validate, raw] of bad) {
      expect(() => validate(raw)).toThrow(IpcRequestError)
    }
  })

  it('accepts the batch, sample order, count, progress and backup fields', () => {
    expect(
      validateBulkPreviewRequest({ ...ref, kind: 'delete', filter: '{}', sampleOrder: 'random' })
    ).toEqual({ ...ref, kind: 'delete', filter: '{}', sampleOrder: 'random' })
    expect(
      validateBulkUpdateRequest({ ...ref, filter: '{}', update: '{}', batchSize: 100_000 })
    ).toEqual({ ...ref, filter: '{}', update: '{}', batchSize: 100_000 })
    expect(validateBulkDeleteRequest({ ...ref, filter: '{}', batchSize: 1 })).toEqual({
      ...ref,
      filter: '{}',
      batchSize: 1
    })
    expect(validateBulkCountRequest({ ...ref, filter: '', maxTimeMS: 500, extra: 1 })).toEqual({
      ...ref,
      filter: '',
      maxTimeMS: 500
    })
    expect(validateBulkProgressRequest({ operationId: 'op', extra: 1 })).toEqual({
      operationId: 'op'
    })
    expect(
      validateBulkBackupRequest({
        ...ref,
        filter: '{}',
        path: 'C:\\backups\\x.json',
        fileName: 'x.json'
      })
    ).toEqual({ ...ref, filter: '{}', path: 'C:\\backups\\x.json', fileName: 'x.json' })
    expect(validateBulkBackupRequest({ ...ref, filter: '{}' })).toEqual({ ...ref, filter: '{}' })
  })

  it('registers every bulk channel', () => {
    const channels: InvokeChannel[] = []
    const registrar: IpcRegistrar = { handle: (channel) => void channels.push(channel) }
    const service = { cancel: vi.fn() } as unknown as BulkService
    registerBulkIpc(registrar, service)
    expect(channels.sort()).toEqual(Object.values(IPC.bulk).sort())
  })
})
