import { describe, expect, it } from 'vitest'
import type { QueryText } from '@shared/types/query'
import {
  cancelOperation,
  completeCount,
  forgetCount,
  completeExplain,
  completeFind,
  createQueryTabState,
  failOperation,
  fromQueryTabSnapshot,
  knownTotal,
  parseCountField,
  parseTimeoutField,
  runningOperations,
  sameQuery,
  startCount,
  startExplain,
  startFind,
  toQueryTabSnapshot,
  toQueryText,
  type FindResult
} from './state'

const query: QueryText = { filter: '{ a: 1 }', projection: '', sort: '', skip: 0, limit: 0 }

function result(overrides: Partial<FindResult> = {}): FindResult {
  return {
    documents: [{ _id: 1 }, { _id: 2 }],
    firstIndex: 0,
    hasMore: true,
    durationMs: 3,
    query,
    page: 0,
    pageSize: 50,
    ...overrides
  }
}

describe('field parsing', () => {
  it('parses skip/limit', () => {
    expect(parseCountField('')).toBe(0)
    expect(parseCountField(' 42 ')).toBe(42)
    expect(parseCountField('-1')).toBeNull()
    expect(parseCountField('1.5')).toBeNull()
    expect(parseCountField('abc')).toBeNull()
    expect(parseCountField('99999999999999999999')).toBeNull()
  })

  it('parses the timeout (empty = connection default)', () => {
    expect(parseTimeoutField('')).toBeUndefined()
    expect(parseTimeoutField('0')).toBe(0)
    expect(parseTimeoutField('5000')).toBe(5000)
    expect(parseTimeoutField('5s')).toBeNull()
  })

  it('builds the query text, or null with invalid numbers', () => {
    expect(
      toQueryText({ filter: '{}', projection: '', sort: '{ a: -1 }', skip: '10', limit: '' })
    ).toEqual({ filter: '{}', projection: '', sort: '{ a: -1 }', skip: 10, limit: 0 })
    expect(toQueryText({ filter: '', projection: '', sort: '', skip: 'x', limit: '' })).toBeNull()
  })

  it('compares queries by value', () => {
    expect(sameQuery(query, { ...query })).toBe(true)
    expect(sameQuery(query, { ...query, skip: 1 })).toBe(false)
    expect(sameQuery(null, null)).toBe(true)
    expect(sameQuery(query, null)).toBe(false)
  })
})

describe('find reducers', () => {
  it('starts, completes and keeps the result', () => {
    let state = startFind(createQueryTabState(), 'op1', { query, page: 0, pageSize: 50 })
    expect(state.find).toMatchObject({ status: 'running', operationId: 'op1' })
    state = completeFind(state, 'op1', result())
    expect(state.find.status).toBe('done')
    expect(state.find.result?.documents).toHaveLength(2)
  })

  it('ignores the response of a superseded call', () => {
    let state = startFind(createQueryTabState(), 'old', { query, page: 0, pageSize: 50 })
    state = startFind(state, 'new', { query, page: 1, pageSize: 50 })
    const after = completeFind(state, 'old', result())
    expect(after).toBe(state)
    expect(failOperation(state, 'find', 'old', { code: 'x', message: '' })).toBe(state)
  })

  it('ignores a late response after a stop', () => {
    let state = startFind(createQueryTabState(), 'op', { query, page: 0, pageSize: 50 })
    state = cancelOperation(state, 'find', 'op')
    expect(state.find.status).toBe('cancelled')
    expect(completeFind(state, 'op', result())).toBe(state)
  })

  it('keeps the previous result while a new page loads and after an error', () => {
    let state = completeFind(
      startFind(createQueryTabState(), 'a', { query, page: 0, pageSize: 50 }),
      'a',
      result()
    )
    state = startFind(state, 'b', { query, page: 1, pageSize: 50 })
    expect(state.find.result?.page).toBe(0)
    state = failOperation(state, 'find', 'b', { code: 'errors:query.server', message: 'boom' })
    expect(state.find).toMatchObject({
      status: 'error',
      error: { code: 'errors:query.server', message: 'boom' }
    })
    expect(state.find.result?.page).toBe(0)
  })

  it('takes the page size of the shown result, after a failed change too', () => {
    let state = startFind(createQueryTabState(), 'a', { query, page: 0, pageSize: 50 })
    state = completeFind(state, 'a', result())
    state = startFind({ ...state, pageSize: 100 }, 'b', { query, page: 0, pageSize: 100 })
    state = failOperation(state, 'find', 'b', { code: 'x', message: '' })
    expect(state.pageSize).toBe(100)
    state = startFind(state, 'c', { query, page: 0, pageSize: 50 })
    expect(completeFind(state, 'c', result()).pageSize).toBe(50)
  })

  it('expands a lone document and keeps expansion on refresh', () => {
    let state = completeFind(
      startFind(createQueryTabState(), 'a', { query, page: 0, pageSize: 50 }),
      'a',
      result({ documents: [{ _id: 1 }] })
    )
    expect([...state.tree.expanded]).toEqual(['0'])
    state = { ...state, tree: { expanded: new Set(['0', 'x']), selectedId: 'x' } }
    const refreshed = completeFind(
      startFind(state, 'b', { query, page: 0, pageSize: 50 }),
      'b',
      result({ documents: [{ _id: 1 }] })
    )
    expect(refreshed.tree.selectedId).toBe('x')
    const otherQuery = completeFind(
      startFind(state, 'c', { query: { ...query, skip: 3 }, page: 0, pageSize: 50 }),
      'c',
      result({ query: { ...query, skip: 3 } })
    )
    expect(otherQuery.tree.expanded.size).toBe(0)
  })
})

describe('count and explain reducers', () => {
  it('records the count of the shown query only', () => {
    let state = completeFind(
      startFind(createQueryTabState(), 'f', { query, page: 0, pageSize: 50 }),
      'f',
      result()
    )
    expect(knownTotal(state)).toBeNull()
    state = startCount(state, 'c', query)
    expect(runningOperations(state)).toEqual([{ kind: 'count', id: 'c' }])
    state = completeCount(state, 'c', 2318, 12)
    expect(knownTotal(state)).toBe(2318)
    const other = completeCount(startCount(state, 'c2', { ...query, filter: '{}' }), 'c2', 5, 1)
    expect(knownTotal(other)).toBeNull()
  })

  it('forgets a known total (Refresh: it may be stale)', () => {
    let state = completeFind(
      startFind(createQueryTabState(), 'f', { query, page: 0, pageSize: 50 }),
      'f',
      result()
    )
    state = completeCount(startCount(state, 'c', query), 'c', 2318, 12)
    state = forgetCount(state)
    expect(knownTotal(state)).toBeNull()
    expect(state.count.status).toBe('idle')
  })

  it('ignores superseded counts', () => {
    let state = startCount(createQueryTabState(), 'c1', query)
    state = startCount(state, 'c2', query)
    expect(completeCount(state, 'c1', 1, 1)).toBe(state)
  })

  it('completes explain', () => {
    let state = startExplain(createQueryTabState(), 'e', query)
    state = completeExplain(state, 'e', {
      summary: {
        stages: ['COLLSCAN'],
        isCollectionScan: true,
        docsExamined: 10,
        keysExamined: 0,
        docsReturned: 2,
        executionTimeMs: 1
      },
      plan: {
        verbosity: 'executionStats',
        engine: 'classic',
        sharded: false,
        root: null,
        rejectedPlans: [],
        rejectedPlansHaveStats: false,
        issues: [],
        totalTimeMs: 0
      },
      raw: { ok: 1 }
    })
    expect(state.explain.status).toBe('done')
    expect(state.explain.query).toEqual(query)
    expect(runningOperations(state)).toEqual([])
  })
})

describe('query tab snapshots', () => {
  it('keeps only what the user typed or chose', () => {
    const state = {
      ...createQueryTabState(),
      fields: { filter: '{a: 1}', projection: '', sort: '{b: -1}', skip: '5', limit: '' },
      readPreference: 'secondary' as const,
      timeoutMs: '1000',
      pageSize: 100,
      viewMode: 'table' as const,
      resultTab: 'code' as const
    }
    const snapshot = JSON.parse(JSON.stringify(toQueryTabSnapshot(state))) as unknown
    expect(Object.keys(snapshot as object).sort()).toEqual([
      'autoRefresh',
      'chart',
      'fields',
      'pageSize',
      'readPreference',
      'resultTab',
      'timeoutMs',
      'viewMode'
    ])
    const restored = fromQueryTabSnapshot(snapshot)
    expect(restored.fields).toEqual(state.fields)
    expect(restored.readPreference).toBe('secondary')
    expect(restored.pageSize).toBe(100)
    expect(restored.viewMode).toBe('table')
    expect(restored.resultTab).toBe('code')
    expect(restored.find.status).toBe('idle')
    expect(restored.find.result).toBeNull()
  })

  it('falls back to defaults for invalid values', () => {
    const defaults = createQueryTabState()
    const restored = fromQueryTabSnapshot({
      fields: { filter: 7, sort: '{x: 1}' },
      readPreference: 'everywhere',
      timeoutMs: null,
      pageSize: 13,
      viewMode: 'grid',
      resultTab: 1
    })
    expect(restored.fields).toEqual({ ...defaults.fields, sort: '{x: 1}' })
    expect(restored.readPreference).toBeNull()
    expect(restored.timeoutMs).toBe('')
    expect(restored.pageSize).toBe(defaults.pageSize)
    expect(restored.viewMode).toBe(defaults.viewMode)
    expect(restored.resultTab).toBe(defaults.resultTab)
    expect(fromQueryTabSnapshot('garbage').fields).toEqual(defaults.fields)
  })

  it('keeps the chart settings, and gives old tabs the default ones', () => {
    const state = createQueryTabState()
    const chart = { ...state.chart, type: 'bars' as const, maxDocuments: 5000 }
    const snapshot = JSON.parse(
      JSON.stringify(toQueryTabSnapshot({ ...state, resultTab: 'chart', chart }))
    ) as unknown
    const restored = fromQueryTabSnapshot(snapshot)
    expect(restored.chart).toEqual(chart)
    expect(restored.resultTab).toBe('chart')
    expect(fromQueryTabSnapshot({ fields: {} }).chart).toEqual(state.chart)
  })
})
