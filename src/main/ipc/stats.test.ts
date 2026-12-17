import { IPC } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { StatsService } from '../services/stats/stats-service'
import type { IpcRegistrar } from './handler'
import { registerStatsIpc } from './stats'

describe('registerStatsIpc', () => {
  it('validates the refs and forwards them to the service', async () => {
    const handlers = new Map<string, (request: unknown) => unknown>()
    const registrar = {
      handle: (
        channel: string,
        handler: (request: never) => unknown,
        validate: (raw: unknown) => unknown
      ) => handlers.set(channel, (raw) => handler(validate(raw) as never))
    } as unknown as IpcRegistrar
    const service = {
      database: vi.fn().mockResolvedValue({}),
      collection: vi.fn().mockResolvedValue({})
    }
    registerStatsIpc(registrar, service as unknown as StatsService)
    await handlers.get(IPC.stats.database)?.({ connectionId: 'c', database: 'db', x: 1 })
    expect(service.database).toHaveBeenCalledWith({ connectionId: 'c', database: 'db' })
    await handlers.get(IPC.stats.collection)?.({
      connectionId: 'c',
      database: 'db',
      collection: 'k'
    })
    expect(service.collection).toHaveBeenCalledWith({
      connectionId: 'c',
      database: 'db',
      collection: 'k'
    })
    expect(() => handlers.get(IPC.stats.database)?.({ connectionId: 'c', database: '' })).toThrow()
    expect(() =>
      handlers.get(IPC.stats.collection)?.({ connectionId: 'c', database: 'db' })
    ).toThrow()
  })
})
