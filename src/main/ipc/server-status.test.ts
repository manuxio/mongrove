import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { MAX_SLOW_QUERIES, MAX_SLOWMS } from '@shared/types/server-status'
import { describe, expect, it, vi } from 'vitest'
import type { ProfilerService } from '../services/server-status/profiler-service'
import type { ServerStatusService } from '../services/server-status/server-status-service'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'
import {
  registerServerStatusIpc,
  validateCurrentOpRequest,
  validateKillOpRequest,
  validateSetProfilingLevelRequest,
  validateSlowQueriesRequest
} from './server-status'

const db = { connectionId: 'c', database: 'd' }

describe('server status request validation', () => {
  it('accepts valid requests and drops unknown keys', () => {
    expect(validateCurrentOpRequest({ connectionId: 'c', includeIdle: true, x: 1 })).toEqual({
      connectionId: 'c',
      includeIdle: true
    })
    for (const opid of [{ $numberInt: '12' }, { $numberLong: '12' }, 12, 'shard01:12']) {
      expect(validateKillOpRequest({ connectionId: 'c', opid, confirmName: '12' })).toEqual({
        connectionId: 'c',
        opid,
        confirmName: '12'
      })
    }
    expect(validateSetProfilingLevelRequest({ ...db, level: 1, slowms: 100 })).toEqual({
      ...db,
      level: 1,
      slowms: 100
    })
    expect(
      validateSlowQueriesRequest({
        ...db,
        collection: 'x',
        op: 'query',
        minMillis: 5,
        sort: 'ts',
        limit: 10,
        other: true
      })
    ).toEqual({ ...db, collection: 'x', op: 'query', minMillis: 5, sort: 'ts', limit: 10 })
  })

  it('rejects wrong shapes', () => {
    const bad: [(raw: unknown) => unknown, unknown][] = [
      [validateCurrentOpRequest, { connectionId: 'c' }],
      [validateCurrentOpRequest, { includeIdle: false }],
      [validateKillOpRequest, { connectionId: 'c' }],
      [validateKillOpRequest, { connectionId: 'c', opid: 1.5 }],
      [validateKillOpRequest, { connectionId: 'c', opid: '' }],
      [validateKillOpRequest, { connectionId: 'c', opid: { $where: '1' } }],
      [validateKillOpRequest, { connectionId: 'c', opid: 1, confirmName: 2 }],
      [validateSetProfilingLevelRequest, { ...db, level: 3, slowms: 1 }],
      [validateSetProfilingLevelRequest, { ...db, level: '1', slowms: 1 }],
      [validateSetProfilingLevelRequest, { ...db, level: 1, slowms: -1 }],
      [validateSetProfilingLevelRequest, { ...db, level: 1, slowms: MAX_SLOWMS + 1 }],
      [validateSetProfilingLevelRequest, { connectionId: 'c', level: 1, slowms: 1 }],
      [validateSlowQueriesRequest, { ...db, sort: 'size', limit: 1 }],
      [validateSlowQueriesRequest, { ...db, sort: 'ts', limit: 0 }],
      [validateSlowQueriesRequest, { ...db, sort: 'ts', limit: MAX_SLOW_QUERIES + 1 }],
      [validateSlowQueriesRequest, { ...db, sort: 'ts', limit: 1, minMillis: -1 }],
      [validateSlowQueriesRequest, { ...db, sort: 'ts', limit: 1, collection: '' }],
      [validateSlowQueriesRequest, [db]]
    ]
    for (const [validate, raw] of bad) {
      expect(() => validate(raw), JSON.stringify(raw)).toThrow(IpcRequestError)
    }
  })
})

describe('registerServerStatusIpc', () => {
  it('registers the seven channels with the services of the request', async () => {
    const handlers = new Map<InvokeChannel, (request: unknown) => unknown>()
    const registrar: IpcRegistrar = {
      handle: (channel, handler) => {
        handlers.set(channel, (request) => handler(request as never, { senderFrame: null }))
      }
    }
    const serverStatus = {
      overview: vi.fn().mockResolvedValue({}),
      raw: vi.fn().mockResolvedValue({}),
      currentOp: vi.fn().mockResolvedValue({ ops: [], allUsers: true }),
      killOp: vi.fn().mockResolvedValue(undefined)
    }
    const profiler = {
      status: vi.fn().mockResolvedValue({}),
      setLevel: vi.fn().mockResolvedValue({}),
      slowQueries: vi.fn().mockResolvedValue({ entries: [] })
    }
    const servicesFor = vi.fn(() => ({
      serverStatus: serverStatus as unknown as ServerStatusService,
      profiler: profiler as unknown as ProfilerService
    }))
    registerServerStatusIpc(registrar, servicesFor)
    expect([...handlers.keys()].sort()).toEqual(
      [...Object.values(IPC.serverStatus), ...Object.values(IPC.profiler)].sort()
    )
    await handlers.get(IPC.serverStatus.overview)?.({ connectionId: 'c' })
    expect(serverStatus.overview).toHaveBeenCalledWith('c')
    await handlers.get(IPC.serverStatus.killOp)?.({ connectionId: 'c', opid: 5 })
    expect(serverStatus.killOp).toHaveBeenCalledWith({ connectionId: 'c', opid: 5 })
    await handlers.get(IPC.profiler.status)?.(db)
    expect(profiler.status).toHaveBeenCalledWith(db)
    expect(servicesFor).toHaveBeenCalledTimes(3)
  })
})
