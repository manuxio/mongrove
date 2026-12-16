import { BSONRegExp, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  formatIndexKeys,
  indexKeyFields,
  isCollectionScanPlan,
  queryShapeFromCommand,
  queryShapeFromPipeline,
  splitNamespace,
  suggestIndex
} from './suggest'

const keysOf = (result: ReturnType<typeof suggestIndex>): string =>
  result.ok ? formatIndexKeys(result.keys) : `no: ${result.reason}`

describe('suggestIndex (Equality → Sort → Range)', () => {
  it('orders equality, then sort, then range fields', () => {
    const result = suggestIndex({
      filter: { createdAt: { $gte: new Date(0) }, status: 'open', customer: new ObjectId() },
      sort: { priority: -1 }
    })
    expect(result).toEqual({
      ok: true,
      keys: [
        { field: 'status', direction: 1 },
        { field: 'customer', direction: 1 },
        { field: 'priority', direction: -1 },
        { field: 'createdAt', direction: 1 }
      ],
      equality: ['status', 'customer'],
      sort: ['priority'],
      range: ['createdAt']
    })
    expect(keysOf(result)).toBe('{ status: 1, customer: 1, priority: -1, createdAt: 1 }')
  })

  it('classifies operators', () => {
    expect(keysOf(suggestIndex({ filter: { a: { $in: [1, 2] }, b: { $ne: 1 } } }))).toBe(
      '{ a: 1, b: 1 }'
    )
    expect(keysOf(suggestIndex({ filter: { b: { $exists: true }, a: { $eq: 3 } } }))).toBe(
      '{ a: 1, b: 1 }'
    )
    expect(keysOf(suggestIndex({ filter: { name: /^jo/i, age: 30 } }))).toBe('{ age: 1, name: 1 }')
    expect(
      keysOf(suggestIndex({ filter: { name: new BSONRegExp('^jo'), 'addr.city': 'Rome' } }))
    ).toBe('{ "addr.city": 1, name: 1 }')
    // A sub-document literal is an exact match on the field.
    expect(keysOf(suggestIndex({ filter: { size: { h: 14, w: 21 } } }))).toBe('{ size: 1 }')
    // Equality wins when the same field is also a range.
    expect(keysOf(suggestIndex({ filter: { $and: [{ a: 1 }, { a: { $gt: 0 } }] } }))).toBe(
      '{ a: 1 }'
    )
  })

  it('reads sort directions from BSON numbers and skips $meta', () => {
    const result = suggestIndex({
      filter: { a: 1 },
      sort: { b: new Int32(-1), c: Long.fromNumber(1), score: { $meta: 'textScore' } }
    })
    expect(keysOf(result)).toBe('{ a: 1, b: -1, c: 1 }')
  })

  it('does not repeat a sort field that is also an equality or a range', () => {
    expect(keysOf(suggestIndex({ filter: { a: 1, d: { $gt: 1 } }, sort: { a: 1, d: -1 } }))).toBe(
      '{ a: 1, d: -1 }'
    )
  })

  it('handles $and and single-branch $or, refuses multi-branch $or', () => {
    expect(keysOf(suggestIndex({ filter: { $or: [{ a: 1 }] } }))).toBe('{ a: 1 }')
    expect(suggestIndex({ filter: { $or: [{ a: 1 }, { b: 2 }] } })).toEqual({
      ok: false,
      reason: 'or'
    })
  })

  it('gives a reason when no index is proposed', () => {
    expect(suggestIndex({})).toEqual({ ok: false, reason: 'noFields' })
    expect(suggestIndex({ filter: { $expr: { $gt: ['$a', '$b'] } } })).toEqual({
      ok: false,
      reason: 'noFields'
    })
    expect(suggestIndex({ filter: { _id: 1 } })).toEqual({ ok: false, reason: 'idOnly' })
    expect(suggestIndex({ filter: { $text: { $search: 'x' } } })).toEqual({
      ok: false,
      reason: 'unsupported'
    })
    expect(suggestIndex({ filter: { loc: { $near: [0, 0] } } })).toEqual({
      ok: false,
      reason: 'unsupported'
    })
  })

  it('detects an existing index that already starts with the proposal', () => {
    const shape = { filter: { a: 1 }, sort: { b: -1 } }
    expect(suggestIndex(shape, [{ a: 1, b: -1, c: 1 }])).toEqual({ ok: false, reason: 'covered' })
    expect(suggestIndex(shape, [{ a: -1, b: 1 }])).toEqual({ ok: false, reason: 'covered' })
    expect(suggestIndex(shape, [{ a: 1, b: 1 }]).ok).toBe(true)
    expect(suggestIndex(shape, [{ b: -1, a: 1 }]).ok).toBe(true)
  })

  it('caps the number of fields', () => {
    const filter = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, i]))
    const result = suggestIndex({ filter })
    expect(result.ok && result.keys.length).toBe(32)
  })
})

describe('query shapes', () => {
  it('reads the leading $match and $sort of a pipeline', () => {
    expect(
      queryShapeFromPipeline([
        { $match: { a: 1 } },
        { $sort: { b: -1 } },
        { $match: { c: { $gt: 1 } } },
        { $group: { _id: '$a' } },
        { $match: { ignored: 1 } }
      ])
    ).toEqual({ filter: { $and: [{ a: 1 }, { c: { $gt: 1 } }] }, sort: { b: -1 } })
    expect(queryShapeFromPipeline([{ $project: { a: 1 } }, { $match: { a: 1 } }])).toEqual({})
  })

  it('reads commands of every kind', () => {
    expect(queryShapeFromCommand({ find: 'c', filter: { a: 1 }, sort: { b: 1 } })).toEqual({
      shape: { filter: { a: 1 }, sort: { b: 1 } },
      collection: 'c'
    })
    expect(
      queryShapeFromCommand({ aggregate: 'c', pipeline: [{ $match: { a: 1 } }], cursor: {} })
    ).toEqual({ shape: { filter: { a: 1 } }, collection: 'c' })
    expect(queryShapeFromCommand({ count: 'c', query: { a: 1 } })?.shape).toEqual({
      filter: { a: 1 }
    })
    expect(queryShapeFromCommand({ distinct: 'c', key: 'k', query: { a: 1 } })?.shape).toEqual({
      filter: { a: 1 }
    })
    expect(
      queryShapeFromCommand({ findAndModify: 'c', query: { a: 1 }, sort: { b: 1 } })?.shape
    ).toEqual({ filter: { a: 1 }, sort: { b: 1 } })
    expect(
      queryShapeFromCommand({ update: 'c', updates: [{ q: { a: 1 }, u: { $set: { b: 1 } } }] })
    ).toEqual({ shape: { filter: { a: 1 } }, collection: 'c' })
    expect(queryShapeFromCommand({ delete: 'c', deletes: [{ q: { a: 1 } }] })?.shape).toEqual({
      filter: { a: 1 }
    })
    expect(queryShapeFromCommand({ q: { a: 1 }, u: { $set: { b: 1 } } })).toEqual({
      shape: { filter: { a: 1 } }
    })
    expect(queryShapeFromCommand({ explain: { find: 'c', filter: { a: 1 } } })?.collection).toBe(
      'c'
    )
    expect(queryShapeFromCommand({ hello: 1 })).toBeNull()
    expect(queryShapeFromCommand('x')).toBeNull()
  })

  it('splits namespaces and reads plan summaries', () => {
    expect(splitNamespace('shop.orders.archive')).toEqual({
      database: 'shop',
      collection: 'orders.archive'
    })
    expect(splitNamespace('shop')).toBeNull()
    expect(splitNamespace('shop.')).toBeNull()
    expect(isCollectionScanPlan('COLLSCAN')).toBe(true)
    expect(isCollectionScanPlan('IXSCAN { a: 1 }')).toBe(false)
    expect(isCollectionScanPlan(undefined)).toBe(false)
    expect(indexKeyFields({ a: new Int32(-1), b: 'text' })).toEqual([
      { field: 'a', direction: -1 },
      { field: 'b', direction: 1 }
    ])
  })
})
