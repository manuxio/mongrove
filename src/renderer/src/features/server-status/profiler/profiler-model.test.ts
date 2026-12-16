import { describe, expect, it } from 'vitest'
import { MAX_SLOWMS } from '@shared/types/server-status'
import {
  DEFAULT_SLOW_QUERY_FILTERS,
  levelChanged,
  parseSlowms,
  runningThresholdSecs,
  shapeToQueryText,
  slowQueriesRequest
} from './profiler-model'

const ref = { connectionId: 'c', database: 'shop' }

describe('profiler model', () => {
  it('parses slowms', () => {
    expect(parseSlowms(' 100 ')).toBe(100)
    expect(parseSlowms('0')).toBe(0)
    expect(parseSlowms('-1')).toBeNull()
    expect(parseSlowms('1.5')).toBeNull()
    expect(parseSlowms('')).toBeNull()
    expect(parseSlowms(String(MAX_SLOWMS + 1))).toBeNull()
  })

  it('detects a changed level form', () => {
    const current = { level: 0 as const, slowms: 100 }
    expect(levelChanged({ level: 0, slowms: '100' }, current)).toBe(false)
    expect(levelChanged({ level: 1, slowms: '100' }, current)).toBe(true)
    expect(levelChanged({ level: 0, slowms: '50' }, current)).toBe(true)
  })

  it('builds the slow queries request', () => {
    expect(slowQueriesRequest(ref, DEFAULT_SLOW_QUERY_FILTERS)).toEqual({
      ...ref,
      sort: 'millis',
      limit: 100
    })
    expect(
      slowQueriesRequest(ref, {
        collection: ' orders ',
        minMillis: '250',
        op: 'query',
        sort: 'ts',
        limit: 50
      })
    ).toEqual({ ...ref, collection: 'orders', minMillis: 250, op: 'query', sort: 'ts', limit: 50 })
    expect(
      slowQueriesRequest(ref, { ...DEFAULT_SLOW_QUERY_FILTERS, minMillis: 'abc' })
    ).not.toHaveProperty('minMillis')
  })

  it('turns a shape into query text and slowms into a threshold', () => {
    expect(shapeToQueryText({ filter: { a: 1 }, sort: { b: -1 } })).toEqual({
      filter: '{ a: 1 }',
      projection: '',
      sort: '{ b: -1 }',
      skip: 0,
      limit: 0
    })
    expect(runningThresholdSecs(100)).toBe(1)
    expect(runningThresholdSecs(2500)).toBe(3)
  })
})
