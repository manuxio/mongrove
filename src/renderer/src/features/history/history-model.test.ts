import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from '@shared/types/history'
import {
  DEFAULT_FILTERS,
  copyTextOf,
  countByType,
  defaultScope,
  filterEntries,
  filterExceptType,
  groupByDay,
  inScope,
  matchesSearch,
  queryParts,
  queryToFields,
  recentQueries,
  relativeDay,
  scopeAvailable,
  stepIndex,
  type HistoryContext
} from './history-model'
import { buildExportFile, parseImportFile } from './history-file'

const query = {
  filter: '{ status: "failed" }',
  projection: '',
  sort: '{ _id: -1 }',
  skip: 0,
  limit: 0
}

let counter = 0
function entry(patch: Partial<HistoryEntry> = {}): HistoryEntry {
  counter++
  return {
    id: `e${counter}`,
    at: '2026-12-16T10:00:00.000Z',
    type: 'find',
    connectionId: 'prod',
    connectionName: 'Production',
    environment: 'production',
    database: 'shop',
    collection: 'orders',
    query,
    text: null,
    durationMs: 10,
    resultCount: 1,
    hasMore: false,
    outcome: 'success',
    error: null,
    note: null,
    savedQueryId: null,
    ...patch
  }
}

const orders: HistoryContext = { connectionId: 'prod', database: 'shop', collection: 'orders' }

describe('scopes', () => {
  it('picks the narrowest scope of the context', () => {
    expect(defaultScope(null)).toBe('all')
    expect(defaultScope(orders)).toBe('collection')
    expect(defaultScope({ ...orders, collection: null })).toBe('database')
    expect(defaultScope({ connectionId: 'prod', database: null, collection: null })).toBe(
      'connection'
    )
    expect(scopeAvailable('collection', { ...orders, collection: null })).toBe(false)
    expect(scopeAvailable('all', null)).toBe(true)
  })

  it('matches entries by collection, database, connection or all', () => {
    const users = entry({ collection: 'users' })
    const other = entry({ connectionId: 'test' })
    expect(inScope(entry(), 'collection', orders)).toBe(true)
    expect(inScope(users, 'collection', orders)).toBe(false)
    expect(inScope(users, 'database', orders)).toBe(true)
    expect(inScope(other, 'connection', orders)).toBe(false)
    expect(inScope(other, 'all', orders)).toBe(true)
  })
})

describe('filters', () => {
  const now = new Date('2026-12-16T12:00:00')
  const list = [
    entry({ type: 'count', durationMs: 2500 }),
    entry({ outcome: 'error', error: { code: 'x', message: 'Unexpected token' } }),
    entry({ savedQueryId: 's1', note: 'monthly report' }),
    entry({ environment: 'test', at: '2026-11-01T10:00:00.000Z' })
  ]

  it('searches query texts, notes and error messages, all terms required', () => {
    expect(matchesSearch(list[2] as HistoryEntry, 'MONTHLY report')).toBe(true)
    expect(matchesSearch(list[1] as HistoryEntry, 'unexpected')).toBe(true)
    expect(matchesSearch(entry(), 'failed orders')).toBe(true)
    expect(matchesSearch(entry(), 'failed users')).toBe(false)
  })

  it('applies type, outcome, slow, saved, environment and date filters', () => {
    const run = (patch: Partial<typeof DEFAULT_FILTERS>): number =>
      filterEntries(list, 'all', null, { ...DEFAULT_FILTERS, ...patch }, now).length
    expect(run({})).toBe(4)
    expect(run({ type: 'count' })).toBe(1)
    expect(run({ outcome: 'error' })).toBe(1)
    expect(run({ outcome: 'success' })).toBe(3)
    expect(run({ slowOnly: true })).toBe(1)
    expect(run({ savedOnly: true })).toBe(1)
    expect(run({ environment: 'test' })).toBe(1)
    expect(run({ date: 'week' })).toBe(3)
    expect(run({ date: 'today' })).toBe(3)
  })

  it('counts types before the type filter (chip counts)', () => {
    const before = filterExceptType(list, 'all', null, { ...DEFAULT_FILTERS, type: 'count' }, now)
    expect(before).toHaveLength(4)
    expect(countByType(before).get('find')).toBe(3)
    expect(countByType(before).get('count')).toBe(1)
  })
})

describe('grouping and texts', () => {
  it('groups by local day keeping the order', () => {
    const a = entry({ at: new Date(2026, 11, 16, 21, 0).toISOString() })
    const b = entry({ at: new Date(2026, 11, 16, 8, 0).toISOString() })
    const c = entry({ at: new Date(2026, 11, 15, 17, 0).toISOString() })
    const groups = groupByDay([a, b, c])
    expect(groups.map((g) => [g.day, g.entries.length])).toEqual([
      ['2026-12-16', 2],
      ['2026-12-15', 1]
    ])
    const now = new Date(2026, 11, 16, 23, 0)
    expect(relativeDay('2026-12-16', now)).toBe('today')
    expect(relativeDay('2026-12-15', now)).toBe('yesterday')
    expect(relativeDay('2026-12-01', now)).toBeNull()
  })

  it('shows the non-empty query parts and copies shell code', () => {
    expect(queryParts({ ...query, skip: 5, limit: 10 })).toEqual([
      { name: 'sort', value: '{ _id: -1 }' },
      { name: 'skip', value: '5' },
      { name: 'limit', value: '10' }
    ])
    expect(copyTextOf(entry())).toContain('.find(')
    expect(copyTextOf(entry({ type: 'count' }))).toContain('count')
    expect(copyTextOf(entry({ type: 'shell', query: null, text: 'db.x.find()' }))).toBe(
      'db.x.find()'
    )
  })

  it('turns a query into tab fields (0 skip / limit as empty)', () => {
    expect(queryToFields({ ...query, limit: 20 })).toEqual({
      filter: query.filter,
      projection: '',
      sort: query.sort,
      skip: '',
      limit: '20'
    })
  })
})

describe('recent queries and Alt+↑ / Alt+↓', () => {
  it('lists distinct queries of the collection, newest first', () => {
    const a = entry({ query: { ...query, filter: '{ a: 1 }' } })
    const b = entry({ query: { ...query, filter: '{ b: 1 }' } })
    const dup = entry({ query: { ...query, filter: '{ a: 1 }' } })
    const elsewhere = entry({ collection: 'users' })
    const shell = entry({ type: 'shell', query: null, text: 'x' })
    const recent = recentQueries([a, b, dup, elsewhere, shell], {
      connectionId: 'prod',
      database: 'shop',
      collection: 'orders'
    })
    expect(recent.map((e) => e.id)).toEqual([a.id, b.id])
  })

  it('steps between the typed text (-1) and the oldest query', () => {
    expect(stepIndex(-1, 1, 2)).toBe(0)
    expect(stepIndex(0, 1, 2)).toBe(1)
    expect(stepIndex(1, 1, 2)).toBeNull()
    expect(stepIndex(0, -1, 2)).toBe(-1)
    expect(stepIndex(-1, -1, 2)).toBeNull()
  })
})

describe('export / import file', () => {
  it('round-trips entries and accepts a bare array', () => {
    const entries = [entry()]
    const file = buildExportFile(entries, new Date('2026-12-16T00:00:00Z'))
    expect(file).toMatchObject({ format: 'mongrove-history', version: 1 })
    expect(parseImportFile(JSON.stringify(file))).toEqual(entries)
    expect(parseImportFile(JSON.stringify(entries))).toEqual(entries)
    expect(parseImportFile('{ nope')).toBeNull()
    expect(parseImportFile(JSON.stringify({ format: 'other', entries: [] }))).toBeNull()
  })
})
