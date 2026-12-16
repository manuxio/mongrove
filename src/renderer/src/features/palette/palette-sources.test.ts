import { describe, expect, it } from 'vitest'
import type { DatabaseContents } from '@shared/types/explorer'
import type { HistoryEntry } from '@shared/types/history'
import { collectionItems, historyItems, queryLine } from './palette-sources'

const contents = (...names: string[]): DatabaseContents =>
  ({
    collections: names.map((name) => ({ name, type: 'collection' })),
    gridFsBuckets: [],
    system: [{ name: 'system.views', type: 'collection' }]
  }) as unknown as DatabaseContents

const key = (...parts: string[]): string => JSON.stringify(parts)

describe('collectionItems', () => {
  it('lists the loaded collections of the given connections, in order', () => {
    const items = collectionItems(
      [
        { connectionId: 'b', name: 'Beta' },
        { connectionId: 'a', name: 'Alpha' }
      ],
      {
        [key('contents', 'a', 'shop')]: contents('orders', 'carts'),
        [key('contents', 'b', 'zoo')]: contents('animals'),
        [key('contents', 'b', 'app')]: contents('users'),
        // Not connected: left out.
        [key('contents', 'c', 'other')]: contents('things')
      }
    )
    expect(items.map((i) => [i.connectionName, i.ref.database, i.label])).toEqual([
      ['Beta', 'app', 'users'],
      ['Beta', 'zoo', 'animals'],
      ['Alpha', 'shop', 'carts'],
      ['Alpha', 'shop', 'orders']
    ])
    expect(items[3]).toMatchObject({
      kind: 'collection',
      ref: { connectionId: 'a', database: 'shop', collection: 'orders' },
      keywords: 'shop.orders Alpha'
    })
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length)
  })

  it('lists GridFS buckets after the collections of their database', () => {
    const withBuckets: DatabaseContents = {
      ...contents('fs.files', 'orders'),
      gridFsBuckets: ['recordings', 'fs']
    }
    const items = collectionItems([{ connectionId: 'a', name: 'Alpha' }], {
      [key('contents', 'a', 'shop')]: withBuckets
    })
    expect(items.map((i) => [i.label, i.bucket ?? false])).toEqual([
      ['fs.files', false],
      ['orders', false],
      ['fs', true],
      ['recordings', true]
    ])
    expect(items[2]).toMatchObject({
      kind: 'collection',
      ref: { connectionId: 'a', database: 'shop', collection: 'fs' },
      keywords: 'shop.fs Alpha GridFS'
    })
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length)
  })
})

const entry = (id: string, patch: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  at: '2026-12-16T10:00:00.000Z',
  type: 'find',
  connectionId: 'a',
  connectionName: 'Alpha',
  environment: 'none',
  database: 'shop',
  collection: 'orders',
  query: { filter: '{ status: "open" }', projection: '', sort: '{ _id: -1 }', skip: 0, limit: 0 },
  text: null,
  durationMs: 5,
  resultCount: 1,
  hasMore: false,
  outcome: 'success',
  error: null,
  note: null,
  savedQueryId: null,
  ...patch
})

describe('historyItems', () => {
  it('keeps reopenable queries, newest first, without repeats on the same collection', () => {
    const items = historyItems(
      [
        entry('1'),
        entry('2'), // same query, same collection: dropped
        entry('3', { collection: 'carts' }), // same query, other collection: kept
        entry('4', { type: 'aggregate', query: null, text: '[]' }), // nothing to reopen
        entry('5', { note: 'open orders' })
      ],
      10
    )
    expect(items.map((i) => i.entry.id)).toEqual(['1', '3'])
    expect(items[0]).toMatchObject({
      id: 'history:1',
      kind: 'history',
      label: '{ status: "open" } sort { _id: -1 }',
      ref: { connectionId: 'a', database: 'shop', collection: 'orders' },
      keywords: 'shop.orders Alpha'
    })
  })

  it('stops at the maximum', () => {
    const entries = Array.from({ length: 5 }, (_, i) =>
      entry(String(i), {
        query: { filter: `{ n: ${i} }`, projection: '', sort: '', skip: 0, limit: 0 }
      })
    )
    expect(historyItems(entries, 3)).toHaveLength(3)
  })
})

describe('queryLine', () => {
  it('shows an empty filter as {} and the options after it', () => {
    expect(queryLine({ filter: '', projection: '{ a: 1 }', sort: '', skip: 5, limit: 10 })).toBe(
      '{} projection { a: 1 } skip 5 limit 10'
    )
  })
})
