import { describe, expect, it } from 'vitest'
import {
  createAggregationTabState,
  fromAggregationTabSnapshot,
  toAggregationTabSnapshot
} from '../aggregation/state'
import { createQueryTabState, fromQueryTabSnapshot, toQueryTabSnapshot } from '../query/state'
import { intervalParts, parseAutoRefreshSetting, remainingParts } from './setting'

describe('auto-refresh setting', () => {
  it('keeps only valid intervals from a snapshot', () => {
    expect(parseAutoRefreshSetting({ intervalMs: 30_000 })).toEqual({ intervalMs: 30_000 })
    expect(parseAutoRefreshSetting({ intervalMs: 1_000 })).toBeNull()
    expect(parseAutoRefreshSetting({ intervalMs: '30000' })).toBeNull()
    expect(parseAutoRefreshSetting(null)).toBeNull()
    expect(parseAutoRefreshSetting(undefined)).toBeNull()
  })

  it('is saved with query and aggregation tabs; old snapshots have none', () => {
    const query = { ...createQueryTabState(), autoRefresh: { intervalMs: 60_000 } }
    expect(fromQueryTabSnapshot(toQueryTabSnapshot(query)).autoRefresh).toEqual({
      intervalMs: 60_000
    })
    expect(fromQueryTabSnapshot({ fields: {} }).autoRefresh).toBeNull()

    const aggregation = { ...createAggregationTabState(), autoRefresh: { intervalMs: 5_000 } }
    expect(fromAggregationTabSnapshot(toAggregationTabSnapshot(aggregation)).autoRefresh).toEqual({
      intervalMs: 5_000
    })
    expect(fromAggregationTabSnapshot({ stages: [] }).autoRefresh).toBeNull()
  })

  it('splits intervals and time left for display', () => {
    expect(intervalParts(5_000)).toEqual({ value: 5, unit: 's' })
    expect(intervalParts(90_000)).toEqual({ value: 90, unit: 's' })
    expect(intervalParts(5 * 60_000)).toEqual({ value: 5, unit: 'min' })
    expect(intervalParts(2 * 3_600_000)).toEqual({ value: 2, unit: 'h' })
    expect(remainingParts(29_100)).toEqual({ value: 30, unit: 's' })
    expect(remainingParts(150_000)).toEqual({ value: 3, unit: 'min' })
  })
})
