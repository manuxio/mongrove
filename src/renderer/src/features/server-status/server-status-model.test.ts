import { describe, expect, it } from 'vitest'
import { toIpc } from '@shared/bson-serialize'
import type { CurrentOpEntry, ServerStatusSnapshot } from '@shared/types/server-status'
import { EMPTY_OPS_FILTER, filterOps, opTypes, planLabel, planTone } from './current-ops'
import {
  appendSample,
  computeRates,
  niceMax,
  overallHealth,
  peakTotal,
  toSample,
  uptimeParts,
  type Sample
} from './metrics'

const counters = (n: number): Sample['opcounters'] => ({
  query: n,
  insert: 2 * n,
  update: 0,
  delete: 0,
  getmore: 0,
  command: 10 * n
})

const sample = (at: number, n: number, uptime = at / 1000): Sample => ({
  at,
  uptimeSeconds: uptime,
  opcounters: counters(n),
  bytesIn: 100 * n,
  bytesOut: 1000 * n
})

function snapshot(patch: Partial<ServerStatusSnapshot> = {}): ServerStatusSnapshot {
  return {
    sampledAt: '2026-01-01T00:00:10.000Z',
    host: 'h:27017',
    version: '8.0.0',
    process: 'mongod',
    topology: 'standalone',
    uptimeSeconds: 100,
    connections: { current: 10, available: 990 },
    memory: {},
    network: { bytesIn: 1, bytesOut: 2, numRequests: 3 },
    opcounters: counters(1),
    ...patch
  }
}

describe('samples and rates', () => {
  it('computes per-second rates per type and network', () => {
    const rates = computeRates([sample(0, 0), sample(2000, 10)])
    expect(rates).toHaveLength(1)
    expect(rates[0]?.ops.query).toBe(5)
    expect(rates[0]?.ops.insert).toBe(10)
    expect(rates[0]?.ops.command).toBe(50)
    expect(rates[0]?.total).toBe(65)
    expect(rates[0]?.bytesInPerSec).toBe(500)
    expect(rates[0]?.bytesOutPerSec).toBe(5000)
  })

  it('skips restarts and keeps the window', () => {
    expect(computeRates([sample(0, 100, 500), sample(1000, 1, 1)])).toEqual([])
    let samples: Sample[] = []
    for (let i = 0; i < 10; i++) samples = appendSample(samples, sample(i * 1000, i), 3000)
    // One sample before the window is kept to compute the first rate.
    expect(samples.map((s) => s.at)).toEqual([5000, 6000, 7000, 8000, 9000])
    expect(appendSample(samples, sample(9000, 99), 3000)).toHaveLength(5)
  })

  it('takes the sample time from the server, or the receive time', () => {
    expect(toSample(snapshot(), 5).at).toBe(Date.parse('2026-01-01T00:00:10.000Z'))
    expect(toSample(snapshot({ sampledAt: 'x' }), 5).at).toBe(5)
  })

  it('finds the peak and a nice axis maximum', () => {
    expect(peakTotal(computeRates([sample(0, 0), sample(1000, 1), sample(2000, 5)]))).toBe(52)
    expect(niceMax(0)).toBe(1)
    expect(niceMax(52)).toBe(100)
    expect(niceMax(7)).toBe(10)
    expect(niceMax(130)).toBe(200)
    expect(niceMax(0.3)).toBe(0.5)
  })

  it('splits the uptime', () => {
    expect(uptimeParts(41 * 86_400 + 6 * 3600 + 120)).toEqual({ days: 41, hours: 6, minutes: 2 })
  })
})

describe('overall health', () => {
  it('is healthy, warning or critical', () => {
    expect(overallHealth(snapshot())).toBe('healthy')
    expect(overallHealth(snapshot({ connections: { current: 99, available: 1 } }))).toBe('warning')
    const members = [
      { name: 'a', state: 'PRIMARY', health: 1, self: true },
      { name: 'b', state: 'SECONDARY', health: 1, self: false, lagSeconds: 30 }
    ]
    expect(
      overallHealth(snapshot({ replication: { available: true, setName: 'rs', members } }))
    ).toBe('warning')
    expect(
      overallHealth(
        snapshot({
          replication: {
            available: true,
            setName: 'rs',
            members: [
              ...members,
              { name: 'c', state: '(not reachable/healthy)', health: 0, self: false }
            ]
          }
        })
      )
    ).toBe('critical')
  })
})

const op = (patch: Partial<CurrentOpEntry>): CurrentOpEntry => ({
  opid: toIpc(1),
  opidText: '1',
  type: 'query',
  ns: 'shop.orders',
  active: true,
  raw: toIpc({}),
  ...patch
})

describe('current operations filter', () => {
  const ops = [
    op({ opidText: '1', secsRunning: 48.2, planSummary: 'COLLSCAN', client: '10.0.1.40' }),
    op({ opidText: '2', type: 'update', ns: 'routing.queues', secsRunning: 0.5 }),
    op({ opidText: '3', ns: 'shop.orders.files', secsRunning: 3, appName: 'reporting' }),
    op({ opidText: '4', ns: 'shopping.carts', type: 'command' })
  ]
  const ids = (list: CurrentOpEntry[]): string[] => list.map((o) => o.opidText)

  it('filters by duration, namespace, type and text', () => {
    expect(ids(filterOps(ops, EMPTY_OPS_FILTER))).toEqual(['1', '2', '3', '4'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, minSecs: 1 }))).toEqual(['1', '3'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, ns: 'shop' }))).toEqual(['1', '3'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, ns: 'shop.orders' }))).toEqual(['1'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, type: 'update' }))).toEqual(['2'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, text: 'REPORT' }))).toEqual(['3'])
    expect(ids(filterOps(ops, { ...EMPTY_OPS_FILTER, text: 'collscan' }))).toEqual(['1'])
  })

  it('lists types and describes plans', () => {
    expect(opTypes(ops)).toEqual(['command', 'query', 'update'])
    expect(planTone('COLLSCAN')).toBe('danger')
    expect(planTone('IXSCAN { a: 1 }')).toBe('neutral')
    expect(planLabel('IXSCAN { a: 1 }')).toBe('IXSCAN')
    expect(planLabel(undefined)).toBeNull()
  })
})

describe('suggestion target', () => {
  it('reads the collection from the command or the namespace', async () => {
    const { suggestionTarget } = await import('./suggestion-target')
    expect(suggestionTarget('c', 'shop.$cmd', { find: 'orders', filter: { a: 1 } })).toEqual({
      target: { connectionId: 'c', database: 'shop', collection: 'orders' },
      shape: { filter: { a: 1 } }
    })
    expect(suggestionTarget('c', 'shop.orders', { q: { a: 1 } })?.target.collection).toBe('orders')
    expect(suggestionTarget('c', 'shop.system.profile', { find: 'system.profile' })).toBeNull()
    expect(suggestionTarget('c', 'shop.orders', { hello: 1 })).toBeNull()
    expect(suggestionTarget('c', '', { find: 'x' })).toBeNull()
  })
})
