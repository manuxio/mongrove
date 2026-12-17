import { Decimal128, Double, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { categoryOf, toNumber, toTime, valueAt, valuesAt } from './values'

describe('toNumber', () => {
  it('reads every numeric BSON type', () => {
    expect(toNumber(new Int32(7))).toBe(7)
    expect(toNumber(new Double(2.5))).toBe(2.5)
    expect(toNumber(Long.fromString('9007199254740993'))).toBe(9007199254740992)
    expect(toNumber(Decimal128.fromString('12.75'))).toBe(12.75)
    expect(toNumber(3)).toBe(3)
  })

  it('refuses strings, booleans, dates and non-finite values', () => {
    expect(toNumber('12')).toBeNull()
    expect(toNumber(true)).toBeNull()
    expect(toNumber(new Date(0))).toBeNull()
    expect(toNumber(new Double(Number.NaN))).toBeNull()
    expect(toNumber(null)).toBeNull()
  })
})

describe('toTime', () => {
  it('reads dates, and ObjectIds only when allowed', () => {
    const id = ObjectId.createFromTime(1_700_000_000)
    expect(toTime(new Date(5))).toBe(5)
    expect(toTime(id)).toBeNull()
    expect(toTime(id, true)).toBe(1_700_000_000_000)
  })

  it('never parses ISO strings', () => {
    expect(toTime('2026-01-01T00:00:00Z')).toBeNull()
  })
})

describe('categoryOf', () => {
  it('labels scalars and refuses null and containers', () => {
    const id = new ObjectId()
    expect(categoryOf('paid')).toBe('paid')
    expect(categoryOf(true)).toBe('true')
    expect(categoryOf(new Int32(3))).toBe('3')
    expect(categoryOf(id)).toBe(id.toHexString())
    expect(categoryOf('')).toBe('')
    expect(categoryOf(null)).toBeNull()
    expect(categoryOf({ a: 1 })).toBeNull()
  })
})

describe('valuesAt', () => {
  const doc = { a: { b: 1 }, items: [{ price: 2 }, { price: 3 }], tags: ['x', 'y'], n: null }

  it('follows dotted paths and traverses arrays', () => {
    expect(valuesAt(doc, 'a.b')).toEqual([1])
    expect(valuesAt(doc, 'items.price')).toEqual([2, 3])
    expect(valuesAt(doc, 'tags')).toEqual(['x', 'y'])
    expect(valuesAt(doc, 'missing.path')).toEqual([])
    expect(valuesAt(doc, 'n')).toEqual([null])
  })

  it('gives a single value only when there is exactly one', () => {
    expect(valueAt(doc, 'a.b')).toBe(1)
    expect(valueAt(doc, 'items.price')).toBeUndefined()
  })
})
