import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { ExplorerService } from '../services/explorer/explorer-service'
import type { QueryService } from '../services/query/query-service'
import { IpcRequestError } from './errors'
import {
  registerExplorerIpc,
  validateCollectionRef,
  validateConnectionIdRequest,
  validateDatabaseRef
} from './explorer'
import type { IpcRegistrar, InvokeHandler, RequestValidator } from './handler'
import {
  registerQueryIpc,
  validateCancelRequest,
  validateCountRequest,
  validateExplainRequest,
  validateFindRequest
} from './query'

const validFind = {
  connectionId: 'c',
  database: 'd',
  collection: 'x',
  operationId: 'op-1',
  page: 0,
  pageSize: 50,
  query: { filter: '{a:1}', projection: '', sort: '', skip: 0, limit: 0 }
}

describe('explorer request validation', () => {
  it('accepts valid refs and drops unknown keys', () => {
    expect(validateConnectionIdRequest({ connectionId: 'c', extra: 1 })).toEqual({
      connectionId: 'c'
    })
    expect(validateDatabaseRef({ connectionId: 'c', database: 'd' })).toEqual({
      connectionId: 'c',
      database: 'd'
    })
    expect(validateCollectionRef({ connectionId: 'c', database: 'd', collection: 'x' })).toEqual({
      connectionId: 'c',
      database: 'd',
      collection: 'x'
    })
  })

  it('rejects missing, empty or non-string names', () => {
    for (const raw of [
      undefined,
      null,
      'c',
      {},
      { connectionId: '' },
      { connectionId: 1 },
      { connectionId: 'x'.repeat(2000) }
    ]) {
      expect(() => validateConnectionIdRequest(raw)).toThrow(IpcRequestError)
    }
    expect(() => validateDatabaseRef({ connectionId: 'c', database: '' })).toThrow(IpcRequestError)
    expect(() => validateCollectionRef({ connectionId: 'c', database: 'd' })).toThrow(
      IpcRequestError
    )
  })
})

describe('query request validation', () => {
  it('accepts a valid find request and keeps only known keys', () => {
    expect(
      validateFindRequest({ ...validFind, readPreference: 'secondary', maxTimeMS: 0, x: 1 })
    ).toEqual({ ...validFind, readPreference: 'secondary', maxTimeMS: 0 })
  })

  it('rejects invalid paging, numbers, read preference and operation ids', () => {
    const invalid: Array<Record<string, unknown>> = [
      { pageSize: 0 },
      { pageSize: 1001 },
      { pageSize: 10.5 },
      { page: -1 },
      { page: '1' },
      { readPreference: 'fastest' },
      { maxTimeMS: -5 },
      { operationId: '' },
      { operationId: 'x'.repeat(101) },
      { query: { ...validFind.query, skip: -1 } },
      { query: { ...validFind.query, limit: 1.5 } },
      { query: { ...validFind.query, filter: 42 } },
      { query: null },
      { collection: '' }
    ]
    for (const patch of invalid) {
      expect(() => validateFindRequest({ ...validFind, ...patch }), JSON.stringify(patch)).toThrow(
        IpcRequestError
      )
    }
  })

  it('validates count and cancel requests', () => {
    const { page: _page, pageSize: _pageSize, ...count } = validFind
    expect(validateCountRequest(count)).toEqual(count)
    expect(validateCancelRequest({ operationId: 'op-1' })).toEqual({ operationId: 'op-1' })
    expect(() => validateCancelRequest({})).toThrow(IpcRequestError)
  })

  it('validates the explain verbosity', () => {
    const { page: _page, pageSize: _pageSize, ...explain } = validFind
    expect(validateExplainRequest(explain)).toEqual(explain)
    expect(validateExplainRequest({ ...explain, verbosity: 'allPlansExecution' })).toEqual({
      ...explain,
      verbosity: 'allPlansExecution'
    })
    for (const verbosity of ['queryPlanner', 'ALL', 1, null]) {
      expect(() => validateExplainRequest({ ...explain, verbosity })).toThrow(IpcRequestError)
    }
  })
})

describe('registration', () => {
  function fakeRegistrar() {
    const handlers = new Map<string, { handler: unknown; validate: unknown }>()
    const registrar: IpcRegistrar = {
      handle<C extends InvokeChannel>(
        channel: C,
        handler: InvokeHandler<C>,
        validate: RequestValidator<C>
      ) {
        handlers.set(channel, { handler, validate })
      }
    }
    return { registrar, handlers }
  }

  it('registers the explorer and query channels and forwards to the services', async () => {
    const { registrar, handlers } = fakeRegistrar()
    const explorer = {
      listDatabases: vi.fn().mockResolvedValue([]),
      databaseContents: vi.fn().mockResolvedValue({}),
      listIndexes: vi.fn().mockResolvedValue([])
    }
    const queries = {
      find: vi.fn().mockResolvedValue({}),
      count: vi.fn(),
      explain: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined)
    }
    registerExplorerIpc(registrar, explorer as unknown as ExplorerService)
    registerQueryIpc(registrar, queries as unknown as QueryService)
    expect([...handlers.keys()].sort()).toEqual(
      [...Object.values(IPC.explorer), ...Object.values(IPC.query)].sort()
    )

    const call = (channel: string, request: unknown): unknown => {
      const entry = handlers.get(channel)!
      const handler = entry.handler as (request: unknown, event: unknown) => unknown
      return handler(request, { senderFrame: null })
    }
    await call(IPC.explorer.databaseContents, { connectionId: 'c', database: 'd' })
    expect(explorer.databaseContents).toHaveBeenCalledWith('c', 'd')
    await call(IPC.query.cancel, { operationId: 'op' })
    expect(queries.cancel).toHaveBeenCalledWith('op')
    await call(IPC.query.find, validFind)
    expect(queries.find).toHaveBeenCalledWith(validFind)
  })
})
