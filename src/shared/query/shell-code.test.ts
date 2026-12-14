import { describe, expect, it } from 'vitest'
import type { QueryText } from '../types/query'
import { buildCountShellCode, buildFindShellCode } from './shell-code'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }

describe('buildFindShellCode', () => {
  it('prints a bare find for an empty query', () => {
    expect(buildFindShellCode(target, empty)).toBe(
      'db.getSiblingDB("shop").getCollection("orders").find({})'
    )
  })

  it('prints every part in canonical shell syntax', () => {
    const code = buildFindShellCode(target, {
      filter: `{status:'A', _id: ObjectId('5f1d7f3e9b1e8a3d4c2b1a09'), at: {$gte: new Date('2024-01-01')}}`,
      projection: '{ total: 1, _id: 0 }',
      sort: '{ at: -1 }',
      skip: 10,
      limit: 5
    })
    expect(code).toBe(
      'db.getSiblingDB("shop").getCollection("orders")' +
        '.find({ status: "A", _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), at: { $gte: ISODate("2024-01-01T00:00:00.000Z") } })' +
        '.projection({ total: 1, _id: 0 }).sort({ at: -1 }).skip(10).limit(5)'
    )
  })

  it('omits empty projection/sort and zero skip/limit', () => {
    expect(
      buildFindShellCode(target, { ...empty, filter: '{a:1}', projection: '{}', sort: ' ' })
    ).toBe('db.getSiblingDB("shop").getCollection("orders").find({ a: 1 })')
  })

  it('quotes database and collection names', () => {
    expect(buildFindShellCode({ database: 'my "db"', collection: 'a.b' }, empty)).toBe(
      'db.getSiblingDB("my \\"db\\"").getCollection("a.b").find({})'
    )
  })

  it('keeps invalid fields as typed', () => {
    expect(buildFindShellCode(target, { ...empty, filter: ' { a: ', sort: '{b: x}' })).toBe(
      'db.getSiblingDB("shop").getCollection("orders").find({ a:).sort({b: x})'
    )
  })
})

describe('buildCountShellCode', () => {
  it('prints countDocuments with skip/limit options when set', () => {
    expect(buildCountShellCode(target, { ...empty, filter: '{a: NumberLong(5)}' })).toBe(
      'db.getSiblingDB("shop").getCollection("orders").countDocuments({ a: NumberLong("5") })'
    )
    expect(buildCountShellCode(target, { ...empty, skip: 3, limit: 7 })).toBe(
      'db.getSiblingDB("shop").getCollection("orders").countDocuments({}, { skip: 3, limit: 7 })'
    )
  })
})
