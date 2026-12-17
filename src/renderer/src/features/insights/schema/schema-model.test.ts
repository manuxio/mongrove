import { describe, expect, it } from 'vitest'
import type { AnalyzedField } from '@shared/types/schema-analysis'
import {
  analysisFileName,
  buildFieldTree,
  existsFilter,
  parentPaths,
  parseSampleSize,
  share,
  visibleRows
} from './schema-model'

function field(path: string): AnalyzedField {
  return { path, count: 1, values: 1, types: [], distinct: 1, distinctEstimated: false }
}

describe('parseSampleSize', () => {
  it('accepts whole numbers in range, with group separators', () => {
    expect(parseSampleSize('1000')).toBe(1000)
    expect(parseSampleSize(' 100,000 ')).toBe(100_000)
    expect(parseSampleSize('10.000')).toBe(10_000)
    expect(parseSampleSize('1')).toBe(1)
  })

  it('rejects empty, negative, fractional and out-of-range values', () => {
    for (const text of ['', '0', '-5', '1e3', 'abc', '100001']) {
      expect(parseSampleSize(text), text).toBeNull()
    }
  })
})

describe('field tree', () => {
  const fields = ['_id', 'a', 'a.b', 'a.b.c', 'a.d', 'z', 'q.orphan'].map(field)
  const roots = buildFieldTree(fields)

  it('nests by path and keeps orphans at the top with their full path', () => {
    expect(roots.map((n) => n.name)).toEqual(['_id', 'a', 'q.orphan', 'z'])
    const a = roots[1]
    expect(a?.children.map((n) => [n.name, n.depth])).toEqual([
      ['b', 1],
      ['d', 1]
    ])
    expect(a?.children[0]?.children[0]?.name).toBe('c')
  })

  it('shows children of expanded fields only', () => {
    expect(visibleRows(roots, {}).map((r) => r.node.field.path)).toEqual([
      '_id',
      'a',
      'q.orphan',
      'z'
    ])
    const rows = visibleRows(roots, { a: true, 'a.b': true })
    expect(rows.map((r) => r.node.field.path)).toEqual([
      '_id',
      'a',
      'a.b',
      'a.b.c',
      'a.d',
      'q.orphan',
      'z'
    ])
    expect(rows.find((r) => r.node.field.path === 'a')?.expanded).toBe(true)
    expect(parentPaths(roots)).toEqual(['a', 'a.b'])
  })
})

describe('helpers', () => {
  it('builds the exists filter with quoted dotted paths', () => {
    expect(existsFilter('status')).toBe('{ status: { $exists: true } }')
    expect(existsFilter('items.sku')).toBe('{ "items.sku": { $exists: true } }')
  })

  it('computes shares and file names', () => {
    expect(share(1, 4)).toBe(0.25)
    expect(share(1, 0)).toBe(0)
    expect(analysisFileName({ collection: 'my orders/2026' })).toBe('my_orders_2026-schema.json')
  })
})
