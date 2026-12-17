import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { MAX_EXPIRE_AFTER_SECONDS } from '@shared/types/indexes'
import { describe, expect, it, vi } from 'vitest'
import type { IndexService } from '../services/indexes/index-service'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'
import {
  registerIndexesIpc,
  validateCancelIndexBuildRequest,
  validateCreateIndexRequest,
  validateDropIndexRequest,
  validateSetIndexHiddenRequest
} from './indexes'

const ref = { connectionId: 'c', database: 'd', collection: 'x' }
const keys = { a: { $numberInt: '1' } }

describe('indexes request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    const filter = { a: { $gt: { $numberInt: '1' } } }
    expect(
      validateCreateIndexRequest({
        ...ref,
        keys,
        options: {
          name: 'n',
          unique: true,
          sparse: false,
          hidden: true,
          expireAfterSeconds: 60,
          partialFilterExpression: filter,
          collation: { locale: 'en', strength: { $numberInt: '2' } },
          weights: { title: { $numberInt: '10' } },
          defaultLanguage: 'italian',
          wildcardProjection: { secret: { $numberInt: '0' } },
          background: true
        },
        extra: 1
      })
    ).toEqual({
      ...ref,
      keys,
      options: {
        name: 'n',
        unique: true,
        sparse: false,
        hidden: true,
        expireAfterSeconds: 60,
        partialFilterExpression: filter,
        collation: { locale: 'en', strength: { $numberInt: '2' } },
        weights: { title: { $numberInt: '10' } },
        defaultLanguage: 'italian',
        wildcardProjection: { secret: { $numberInt: '0' } }
      }
    })
    expect(validateCreateIndexRequest({ ...ref, keys })).toEqual({ ...ref, keys, options: {} })
    expect(validateDropIndexRequest({ ...ref, name: 'a_1', confirmName: 'x' })).toEqual({
      ...ref,
      name: 'a_1',
      confirmName: 'x'
    })
    expect(
      validateCancelIndexBuildRequest({ ...ref, indexes: ['a_1', 'b_1'], confirmName: 'x' })
    ).toEqual({ ...ref, indexes: ['a_1', 'b_1'], confirmName: 'x' })
    expect(validateSetIndexHiddenRequest({ ...ref, name: 'a_1', hidden: false })).toEqual({
      ...ref,
      name: 'a_1',
      hidden: false
    })
  })

  it('rejects wrong shapes', () => {
    for (const bad of [undefined, [keys], 'a', 1]) {
      expect(() => validateCreateIndexRequest({ ...ref, keys: bad })).toThrow(IpcRequestError)
    }
    for (const options of [
      [],
      { name: '' },
      { unique: 'yes' },
      { expireAfterSeconds: -1 },
      { expireAfterSeconds: 1.5 },
      { expireAfterSeconds: MAX_EXPIRE_AFTER_SECONDS + 1 },
      { partialFilterExpression: [1] },
      { collation: 'en' },
      { weights: [1] },
      { wildcardProjection: null },
      { defaultLanguage: '' },
      { defaultLanguage: 'x'.repeat(65) },
      { defaultLanguage: 1 }
    ]) {
      expect(() => validateCreateIndexRequest({ ...ref, keys, options })).toThrow(IpcRequestError)
    }
    expect(() => validateDropIndexRequest({ ...ref })).toThrow(IpcRequestError)
    expect(() => validateDropIndexRequest({ ...ref, name: 'a', confirmName: 1 })).toThrow(
      IpcRequestError
    )
    expect(() => validateSetIndexHiddenRequest({ ...ref, name: 'a' })).toThrow(IpcRequestError)
    expect(() => validateSetIndexHiddenRequest({ ...ref, hidden: true })).toThrow(IpcRequestError)
    expect(() => validateDropIndexRequest({ name: 'a' })).toThrow(IpcRequestError)
    for (const indexes of [
      undefined,
      [],
      'a_1',
      [''],
      [1],
      Array.from({ length: 65 }, () => 'a')
    ]) {
      expect(() => validateCancelIndexBuildRequest({ ...ref, indexes })).toThrow(IpcRequestError)
    }
  })
})

describe('registerIndexesIpc', () => {
  it('registers every channel with the service', async () => {
    const handlers = new Map<InvokeChannel, (request: unknown) => unknown>()
    const registrar: IpcRegistrar = {
      handle: (channel, handler) => {
        handlers.set(channel, (request) => handler(request as never, { senderFrame: null }))
      }
    }
    const service = {
      list: vi.fn().mockResolvedValue({ indexes: [], usageAvailable: true, sizeAvailable: true }),
      create: vi.fn().mockResolvedValue({ name: 'a_1' }),
      drop: vi.fn().mockResolvedValue(undefined),
      setHidden: vi.fn().mockResolvedValue(undefined),
      cancelBuild: vi.fn().mockResolvedValue(undefined)
    }
    registerIndexesIpc(registrar, service as unknown as IndexService)
    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.indexes).sort())
    await handlers.get(IPC.indexes.drop)?.({ ...ref, name: 'a_1' })
    expect(service.drop).toHaveBeenCalledWith({ ...ref, name: 'a_1' })
    await handlers.get(IPC.indexes.list)?.(ref)
    expect(service.list).toHaveBeenCalledWith(ref)
    await handlers.get(IPC.indexes.cancelBuild)?.({ ...ref, indexes: ['a_1'] })
    expect(service.cancelBuild).toHaveBeenCalledWith({ ...ref, indexes: ['a_1'] })
  })
})
