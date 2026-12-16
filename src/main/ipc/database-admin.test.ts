import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import {
  MAX_PIPELINE_STAGES,
  registerDatabaseAdminIpc,
  validateCreateCollectionRequest,
  validateDropCollectionRequest,
  validateDropDatabaseRequest,
  validateRenameCollectionRequest,
  validateSetValidationRequest
} from './database-admin'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'

const ref = { connectionId: 'c', database: 'd', collection: 'x' }
const rules = { validator: {}, validationLevel: 'strict', validationAction: 'error' }

describe('databaseAdmin request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    expect(
      validateCreateCollectionRequest({ ...ref, kind: 'capped', size: 1024, max: 5, extra: 1 })
    ).toEqual({ ...ref, kind: 'capped', size: 1024, max: 5 })
    expect(
      validateCreateCollectionRequest({
        ...ref,
        kind: 'view',
        viewOn: 'src',
        pipeline: [{ $match: {} }]
      })
    ).toEqual({ ...ref, kind: 'view', viewOn: 'src', pipeline: [{ $match: {} }] })
    expect(
      validateCreateCollectionRequest({ ...ref, kind: 'collection', validation: rules })
    ).toEqual({ ...ref, kind: 'collection', validation: rules })
    expect(
      validateDropDatabaseRequest({ connectionId: 'c', database: 'd', confirmName: 'd' })
    ).toEqual({ connectionId: 'c', database: 'd', confirmName: 'd' })
    expect(validateDropCollectionRequest({ ...ref, extra: true })).toEqual(ref)
    expect(
      validateRenameCollectionRequest({ ...ref, newName: 'y', dropTarget: true, confirmName: 'y' })
    ).toEqual({ ...ref, newName: 'y', dropTarget: true, confirmName: 'y' })
    expect(validateSetValidationRequest({ ...ref, ...rules })).toEqual({ ...ref, ...rules })
  })

  it('rejects wrong shapes', () => {
    const bad: [(raw: unknown) => unknown, unknown][] = [
      [validateCreateCollectionRequest, { ...ref, kind: 'table' }],
      [validateCreateCollectionRequest, { ...ref, kind: 'capped', size: 0 }],
      [validateCreateCollectionRequest, { ...ref, kind: 'capped', size: 1.5 }],
      [validateCreateCollectionRequest, { ...ref, kind: 'capped', size: '10' }],
      [validateCreateCollectionRequest, { ...ref, kind: 'view', viewOn: '' }],
      [validateCreateCollectionRequest, { ...ref, kind: 'view', viewOn: 'a', pipeline: {} }],
      [validateCreateCollectionRequest, { ...ref, kind: 'view', viewOn: 'a', pipeline: [1] }],
      [
        validateCreateCollectionRequest,
        {
          ...ref,
          kind: 'view',
          viewOn: 'a',
          pipeline: Array.from({ length: MAX_PIPELINE_STAGES + 1 }, () => ({}))
        }
      ],
      [
        validateCreateCollectionRequest,
        { ...ref, kind: 'collection', validation: { ...rules, validationLevel: 'loose' } }
      ],
      [
        validateCreateCollectionRequest,
        { ...ref, kind: 'collection', validation: { ...rules, validator: [] } }
      ],
      [validateDropDatabaseRequest, { connectionId: 'c' }],
      [validateDropCollectionRequest, { ...ref, confirmName: 3 }],
      [validateRenameCollectionRequest, { ...ref }],
      [validateRenameCollectionRequest, { ...ref, newName: 'y', dropTarget: 'yes' }],
      [validateSetValidationRequest, { ...ref, ...rules, validationAction: 'ignore' }],
      [validateSetValidationRequest, { ...ref, validator: {} }]
    ]
    for (const [validate, raw] of bad) {
      expect(() => validate(raw), JSON.stringify(raw)).toThrow(IpcRequestError)
    }
  })
})

describe('registerDatabaseAdminIpc', () => {
  it('registers every channel, with a service or a per-caller factory', async () => {
    const service = {
      createCollection: vi.fn().mockResolvedValue(undefined),
      dropDatabase: vi.fn().mockResolvedValue(undefined),
      dropCollection: vi.fn().mockResolvedValue(undefined),
      renameCollection: vi.fn().mockResolvedValue(undefined),
      collectionOptions: vi.fn().mockResolvedValue({ type: 'collection', capped: false }),
      setValidation: vi.fn().mockResolvedValue(undefined)
    }
    for (const target of [service, () => service]) {
      const handlers = new Map<InvokeChannel, (request: unknown) => unknown>()
      const registrar: IpcRegistrar = {
        handle: (channel, handler) => {
          handlers.set(channel, (request) => handler(request as never, { senderFrame: null }))
        }
      }
      registerDatabaseAdminIpc(
        registrar,
        target as unknown as DatabaseAdminService | (() => DatabaseAdminService)
      )
      expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.databaseAdmin).sort())
      await handlers.get(IPC.databaseAdmin.dropCollection)?.(ref)
      expect(service.dropCollection).toHaveBeenLastCalledWith(ref)
    }
  })
})
