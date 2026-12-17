import { describe, expect, it } from 'vitest'
import type { CollectionStatsRow } from '@shared/types/stats'
import { DEFAULT_COLLECTION_SORT, nextSort, sortCollections } from './collections-sort'

function row(name: string, storageSize?: number): CollectionStatsRow {
  if (storageSize === undefined) return { name, type: 'view' }
  return {
    name,
    type: 'collection',
    storage: {
      count: 1,
      size: storageSize,
      storageSize,
      avgObjSize: 1,
      nindexes: 1,
      totalIndexSize: 1
    }
  }
}

describe('sortCollections', () => {
  const rows = [row('b', 10), row('view'), row('a', 30), row('c10', 20), row('c2', 20)]

  it('sorts numbers either way and keeps rows without numbers last', () => {
    expect(sortCollections(rows, DEFAULT_COLLECTION_SORT).map((r) => r.name)).toEqual([
      'a',
      'c2',
      'c10',
      'b',
      'view'
    ])
    expect(
      sortCollections(rows, { column: 'storageSize', direction: 'asc' }).map((r) => r.name)
    ).toEqual(['b', 'c2', 'c10', 'a', 'view'])
  })

  it('sorts names naturally', () => {
    expect(sortCollections(rows, { column: 'name', direction: 'asc' }).map((r) => r.name)).toEqual([
      'a',
      'b',
      'c2',
      'c10',
      'view'
    ])
  })
})

describe('nextSort', () => {
  it('flips the same column and starts new ones in their natural direction', () => {
    expect(nextSort(DEFAULT_COLLECTION_SORT, 'storageSize').direction).toBe('asc')
    expect(nextSort(DEFAULT_COLLECTION_SORT, 'name')).toEqual({ column: 'name', direction: 'asc' })
    expect(nextSort(DEFAULT_COLLECTION_SORT, 'count')).toEqual({
      column: 'count',
      direction: 'desc'
    })
  })
})
