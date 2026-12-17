import { Binary, Int32 } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { DistinctCounter, EXACT_LIMIT, hash53 } from './cardinality'
import {
  buildHistogram,
  distinctKey,
  Reservoir,
  SchemaAnalyzer,
  STRING_KEYS_PER_FIELD
} from './schema-analyzer'
import { SCHEMA_MAX_PATHS } from './schema-service'

function reservoirOf(values: number[], capacity = 10_000): Reservoir {
  const reservoir = new Reservoir(capacity, () => 0.5)
  for (const value of values) reservoir.add(value)
  return reservoir
}

describe('buildHistogram', () => {
  it('uses one bar per value for a small integer range', () => {
    const histogram = buildHistogram(reservoirOf([1, 2, 2, 3, 3, 3]), 1, 3, { integers: true })
    expect(histogram).toEqual({
      bins: [
        { from: 1, to: 2, count: 1 },
        { from: 2, to: 3, count: 2 },
        { from: 3, to: 4, count: 3 }
      ],
      approximate: false
    })
  })

  it('uses equal-width bars and puts the maximum in the last one', () => {
    const values = Array.from({ length: 101 }, (_, i) => i / 10)
    const { bins } = buildHistogram(reservoirOf(values), 0, 10, { bins: 4 })
    expect(bins.map((b) => [b.from, b.to])).toEqual([
      [0, 2.5],
      [2.5, 5],
      [5, 7.5],
      [7.5, 10]
    ])
    expect(bins.reduce((sum, b) => sum + b.count, 0)).toBe(101)
  })

  it('has a single bar when every value is the same, none without values', () => {
    expect(buildHistogram(reservoirOf([4, 4]), 4, 4).bins).toEqual([{ from: 4, to: 4, count: 2 }])
    expect(buildHistogram(reservoirOf([]), 0, 0).bins).toEqual([])
  })

  it('scales the bars of a partial reservoir to the total', () => {
    const histogram = buildHistogram(reservoirOf([0, 1, 2, 3, 4, 5, 6, 7], 4), 0, 7, { bins: 2 })
    expect(histogram.approximate).toBe(true)
    expect(histogram.bins.reduce((sum, b) => sum + b.count, 0)).toBe(8)
  })
})

describe('DistinctCounter', () => {
  it('counts exactly up to the limit', () => {
    const counter = new DistinctCounter()
    for (let i = 0; i < 500; i++) counter.add(`v${i % 250}`)
    expect(counter.count()).toBe(250)
    expect(counter.estimated).toBe(false)
  })

  it('estimates within a few percent beyond the limit', () => {
    const counter = new DistinctCounter()
    for (let i = 0; i < 50_000; i++) counter.add(`value-${i}`)
    expect(counter.estimated).toBe(true)
    expect(Math.abs(counter.count() - 50_000) / 50_000).toBeLessThan(0.06)
    const small = new DistinctCounter()
    for (let i = 0; i < EXACT_LIMIT + 10; i++) small.add(`k${i}`)
    expect(Math.abs(small.count() - (EXACT_LIMIT + 10)) / EXACT_LIMIT).toBeLessThan(0.06)
  })

  it('hashes to 53-bit integers', () => {
    const h = hash53('abc')
    expect(Number.isSafeInteger(h)).toBe(true)
    expect(h).toBe(hash53('abc'))
    expect(h).not.toBe(hash53('abd'))
  })
})

describe('distinctKey', () => {
  it('shares keys between equal numbers of different types, skips documents', () => {
    expect(distinctKey('int', new Int32(1))).toBe(distinctKey('double', 1))
    expect(distinctKey('object', {})).toBeNull()
    expect(distinctKey('array', [])).toBeNull()
    expect(distinctKey('binData', new Binary(new Uint8Array([1, 2])))).toBe('x0:2:0102')
  })
})

describe('SchemaAnalyzer limits', () => {
  it('stops adding paths at the limit and says so', () => {
    const analyzer = new SchemaAnalyzer()
    const wide = Object.fromEntries(
      Array.from({ length: SCHEMA_MAX_PATHS + 5 }, (_, i) => [`f${i}`, i])
    )
    analyzer.add(wide)
    expect(analyzer.truncated).toBe(true)
    expect(analyzer.fields()).toHaveLength(SCHEMA_MAX_PATHS)
  })

  it('marks string counts as inexact after too many distinct strings, cuts long values', () => {
    const analyzer = new SchemaAnalyzer()
    for (let i = 0; i < STRING_KEYS_PER_FIELD + 10; i++) analyzer.add({ s: `v${i}` })
    analyzer.add({ s: 'x'.repeat(500) })
    analyzer.add({ s: 'x'.repeat(500) })
    const [s] = analyzer.fields()
    expect(s?.strings?.exact).toBe(false)
    expect(s?.strings?.maxLength).toBe(500)
    analyzer.add({ long: 'y'.repeat(300) })
    analyzer.add({ long: 'y'.repeat(300) })
    const long = analyzer.fields().find((f) => f.path === 'long')
    expect(long?.strings?.top).toEqual([{ value: 'y'.repeat(200), count: 2, truncated: true }])
  })

  it('counts a path once per document even inside arrays', () => {
    const analyzer = new SchemaAnalyzer()
    analyzer.add({ a: [{ b: 1 }, { b: 2 }, { c: 3 }] })
    analyzer.add({ a: [] })
    const fields = analyzer.fields()
    expect(fields.find((f) => f.path === 'a')).toMatchObject({ count: 2, values: 2 })
    expect(fields.find((f) => f.path === 'a.b')).toMatchObject({ count: 1, values: 2 })
    expect(fields.find((f) => f.path === 'a')?.arrays).toMatchObject({
      minLength: 0,
      maxLength: 3,
      averageLength: 1.5
    })
  })
})
