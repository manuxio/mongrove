import { IPC } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { ChartDataService } from '../services/charts/chart-data-service'
import { registerChartsIpc, validateChartCancelRequest, validateChartReadRequest } from './charts'
import type { IpcRegistrar } from './handler'

const query = { filter: '{}', projection: '', sort: '', skip: 0, limit: 0 }
const valid = {
  connectionId: 'c1',
  database: 'db',
  collection: 'coll',
  operationId: 'op-1',
  source: { kind: 'find', query },
  fields: ['at', 'customer.city'],
  sort: { field: 'at', direction: -1 },
  limit: 1000,
  maxTimeMS: 500,
  extra: 'dropped'
}

describe('chart request validation', () => {
  it('accepts a valid find request and drops unknown keys', () => {
    const request = validateChartReadRequest(valid)
    expect(request).toEqual({ ...valid, extra: undefined, source: { kind: 'find', query } })
    expect('extra' in request).toBe(false)
  })

  it('accepts an aggregate source with options', () => {
    const request = validateChartReadRequest({
      ...valid,
      source: {
        kind: 'aggregate',
        stages: [{ operator: '$match', body: '{}' }],
        options: {
          allowDiskUse: true,
          collation: '',
          hint: '',
          let: '',
          bypassDocumentValidation: false
        }
      }
    })
    expect(request.source.kind).toBe('aggregate')
  })

  it('rejects limits, field paths, sorts and sources that are not valid', () => {
    for (const patch of [
      { limit: 0 },
      { limit: 100_001 },
      { limit: 1.5 },
      { fields: ['$where'] },
      { fields: ['a..b'] },
      { fields: 'a' },
      { fields: Array.from({ length: 33 }, (_, i) => `f${i}`) },
      { sort: { field: 'a', direction: 2 } },
      { sort: { field: '', direction: 1 } },
      { source: { kind: 'eval' } },
      { source: { kind: 'aggregate', stages: 'x' } },
      { maxTimeMS: -1 },
      { readPreference: 'anywhere' },
      { operationId: '' }
    ]) {
      expect(
        () => validateChartReadRequest({ ...valid, ...patch }),
        JSON.stringify(patch)
      ).toThrow()
    }
  })

  it('validates cancel requests', () => {
    expect(validateChartCancelRequest({ operationId: 'x' })).toEqual({ operationId: 'x' })
    expect(() => validateChartCancelRequest({})).toThrow()
  })
})

describe('registration', () => {
  it('forwards read and cancel to the service', async () => {
    const handlers = new Map<string, (request: unknown) => unknown>()
    const registrar = {
      handle: (
        channel: string,
        handler: (request: never) => unknown,
        validate: (raw: unknown) => unknown
      ) => handlers.set(channel, (raw) => handler(validate(raw) as never))
    } as unknown as IpcRegistrar
    const service = {
      read: vi.fn().mockResolvedValue({ documents: [], durationMs: 1 }),
      cancel: vi.fn().mockResolvedValue(undefined)
    }
    registerChartsIpc(registrar, service as unknown as ChartDataService)
    await handlers.get(IPC.charts.read)?.(valid)
    await handlers.get(IPC.charts.cancel)?.({ operationId: 'op-1' })
    expect(service.read).toHaveBeenCalledWith(expect.objectContaining({ limit: 1000 }))
    expect(service.cancel).toHaveBeenCalledWith('op-1')
  })
})
