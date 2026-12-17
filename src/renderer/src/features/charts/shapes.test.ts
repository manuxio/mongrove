import { Decimal128, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { createChartSettings } from './settings'
import { isEmptyShape, missingField } from './shape'
import { shapeBars } from './shape-bars'
import { shapeHeatmap } from './shape-heatmap'
import { autoBinCount, shapeHistogram } from './shape-histogram'
import { shapeScatter } from './shape-scatter'
import { shapeSingle } from './shape-single'
import { shapeTimeSeries } from './shape-timeseries'
import { MAX_POINTS } from './shape-types'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const START = Date.UTC(2026, 0, 5) // Monday
const base = createChartSettings()

describe('shapeTimeSeries', () => {
  const docs = [
    { at: new Date(START), amount: new Int32(10), status: 'paid' },
    { at: new Date(START + 2 * HOUR), amount: new Int32(30), status: 'open' },
    { at: new Date(START + 2 * DAY), amount: new Int32(5), status: 'paid' },
    { at: 'not a date', amount: new Int32(1) },
    { amount: new Int32(1) }
  ]

  it('counts per bucket, filling empty buckets with 0, and skips documents without a date', () => {
    const shape = shapeTimeSeries(docs, { ...base.timeseries, x: 'at', bucket: 'day' }, 'utc')
    expect(shape.bucket).toBe('day')
    expect(shape.series[0]?.points).toEqual([
      [START, 2],
      [START + DAY, 0],
      [START + 2 * DAY, 1]
    ])
    expect(shape.plotted).toBe(3)
    expect(shape.skipped).toBe(2)
  })

  it('aggregates a numeric field; average leaves gaps', () => {
    const settings = { ...base.timeseries, x: 'at', y: 'amount', bucket: 'day' as const }
    expect(
      shapeTimeSeries(docs, { ...settings, aggregate: 'sum' }, 'utc').series[0]?.points[0]
    ).toEqual([START, 40])
    expect(
      shapeTimeSeries(docs, { ...settings, aggregate: 'avg' }, 'utc').series[0]?.points
    ).toEqual([
      [START, 20],
      [START + 2 * DAY, 5]
    ])
    expect(
      shapeTimeSeries(docs, { ...settings, aggregate: 'max' }, 'utc').series[0]?.points[0]?.[1]
    ).toBe(30)
  })

  it('draws one point per document without grouping, sorted by time, with document indexes', () => {
    const shape = shapeTimeSeries(
      [docs[2], docs[0]],
      { ...base.timeseries, x: 'at', y: 'amount', bucket: 'none' },
      'utc'
    )
    expect(shape.bucket).toBeNull()
    expect(shape.series[0]?.points).toEqual([
      [START, 10],
      [START + 2 * DAY, 5]
    ])
    expect(shape.series[0]?.docs).toEqual([1, 0])
  })

  it('splits by a category, top 8 then Other last', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      at: new Date(START + i * HOUR),
      c: `c${i % 10}`
    }))
    const shape = shapeTimeSeries(
      many,
      { ...base.timeseries, x: 'at', splitBy: 'c', bucket: 'day' },
      'utc'
    )
    expect(shape.series).toHaveLength(9)
    expect(shape.series.at(-1)).toMatchObject({ other: true })
    expect(shape.series.slice(0, 8).every((s) => !s.other)).toBe(true)
  })

  it('uses ObjectId timestamps as times', () => {
    const shape = shapeTimeSeries(
      [{ _id: ObjectId.createFromTime(START / 1000) }],
      { ...base.timeseries, x: '_id', bucket: 'hour' },
      'utc'
    )
    expect(shape.series[0]?.points).toEqual([[START, 1]])
  })

  it('samples beyond 20,000 points', () => {
    const big = Array.from({ length: MAX_POINTS + 5000 }, (_, i) => ({
      at: new Date(START + i),
      v: i
    }))
    const shape = shapeTimeSeries(
      big,
      { ...base.timeseries, x: 'at', y: 'v', bucket: 'none' },
      'utc'
    )
    expect(shape.sampled).toBe(true)
    expect(shape.series[0]?.points).toHaveLength(MAX_POINTS)
  })

  it('keeps the exact text of Long values beyond 2^53', () => {
    const shape = shapeTimeSeries(
      [{ at: new Date(START), v: Long.fromString('9007199254740993') }],
      { ...base.timeseries, x: 'at', y: 'v', bucket: 'none' },
      'utc'
    )
    expect(shape.series[0]?.exact).toEqual(['9007199254740993'])
  })
})

describe('shapeHistogram', () => {
  it('bins numbers with Freedman–Diaconis, clamped to 5–100', () => {
    const docs = Array.from({ length: 1000 }, (_, i) => ({ v: new Int32(i) }))
    const shape = shapeHistogram(docs, { field: 'v', bins: 0 })
    expect(shape.bins.length).toBeGreaterThanOrEqual(5)
    expect(shape.bins.length).toBeLessThanOrEqual(100)
    expect(shape.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(1000)
    expect(autoBinCount([1, 2])).toBe(5)
  })

  it('uses the chosen number of bins and includes the maximum in the last bin', () => {
    const shape = shapeHistogram([{ v: 0 }, { v: 5 }, { v: 10 }, { v: 'x' }], {
      field: 'v',
      bins: 2
    })
    expect(shape.bins).toEqual([
      { from: 0, to: 5, count: 1 },
      { from: 5, to: 10, count: 2 }
    ])
    expect(shape.skipped).toBe(1)
  })

  it('bins dates', () => {
    const shape = shapeHistogram([{ d: new Date(0) }, { d: new Date(DAY) }], {
      field: 'd',
      bins: 5
    })
    expect(shape.time).toBe(true)
  })
})

describe('shapeBars', () => {
  const docs = [
    ...Array.from({ length: 5 }, () => ({ s: 'a', v: new Int32(1) })),
    ...Array.from({ length: 3 }, () => ({ s: 'b', v: new Int32(10) })),
    { s: 'c', v: new Int32(100) },
    { s: 'd', v: Decimal128.fromString('2.5') },
    { tags: ['x', 'y'] },
    { v: new Int32(1) }
  ]

  it('counts the top N and folds the rest into Other, last', () => {
    const more = [...docs, { s: 'e' }, { s: 'f' }, { s: 'g' }]
    const shape = shapeBars(more, { ...base.bars, category: 's', topN: 5 })
    expect(shape.bars.map((bar) => [bar.label, bar.value, bar.other])).toEqual([
      ['a', 5, false],
      ['b', 3, false],
      ['c', 1, false],
      ['d', 1, false],
      ['e', 1, false],
      ['', 2, true]
    ])
    expect(shape.skipped).toBe(2)
  })

  it('aggregates a numeric field and sorts by label', () => {
    const shape = shapeBars(docs, {
      ...base.bars,
      category: 's',
      y: 'v',
      aggregate: 'sum',
      sortBy: 'label',
      topN: 5
    })
    expect(shape.bars.map((bar) => [bar.label, bar.value])).toEqual([
      ['a', 5],
      ['b', 30],
      ['c', 100],
      ['d', 2.5]
    ])
  })

  it('counts every element of an array', () => {
    const shape = shapeBars(docs, { ...base.bars, category: 'tags' })
    expect(shape.bars.map((bar) => bar.label).sort()).toEqual(['x', 'y'])
    expect(shape.plotted).toBe(1)
  })
})

describe('shapeScatter', () => {
  it('keeps the top 3 colours and Other', () => {
    const docs = Array.from({ length: 50 }, (_, i) => ({
      x: i,
      y: new Int32(i * 2),
      c: `k${i % 5}`
    }))
    const shape = shapeScatter(docs, { x: 'x', y: 'y', colorBy: 'c' })
    expect(shape.series.map((s) => s.other)).toEqual([false, false, false, true])
    expect(shape.series[3]?.points).toHaveLength(20)
    expect(shape.series[0]?.points[0]).toEqual([0, 0, 0])
  })

  it('reads dates on an axis and skips incomplete points', () => {
    const shape = shapeScatter([{ x: new Date(5), y: 1 }, { x: new Date(6) }], {
      x: 'x',
      y: 'y',
      colorBy: ''
    })
    expect(shape.xTime).toBe(true)
    expect(shape.plotted).toBe(1)
    expect(shape.skipped).toBe(1)
  })
})

describe('shapeHeatmap', () => {
  it('counts per weekday and hour in UTC', () => {
    const docs = [
      { at: new Date(START + 9 * HOUR) },
      { at: new Date(START + 9 * HOUR + 60_000) },
      { at: new Date(START + DAY + 14 * HOUR) }
    ]
    const shape = shapeHeatmap(docs, { field: 'at', y: '', aggregate: 'count' }, 'utc')
    expect(shape.cells).toEqual([
      [9, 0, 2],
      [14, 1, 1]
    ])
    expect(shape.max).toBe(2)
  })

  it('aggregates a numeric field', () => {
    const docs = [
      { at: new Date(START), v: 2 },
      { at: new Date(START), v: 4 }
    ]
    const shape = shapeHeatmap(docs, { field: 'at', y: 'v', aggregate: 'avg' }, 'utc')
    expect(shape.cells).toEqual([[0, 0, 3]])
  })
})

describe('shapeSingle', () => {
  const docs = [{ v: new Int32(4) }, { v: new Int32(10) }, { v: 'x' }, {}]

  it('counts documents', () => {
    expect(shapeSingle(docs, { field: '', aggregate: 'count' }).value).toBe(4)
  })

  it('sums, averages, min, max and latest', () => {
    expect(shapeSingle(docs, { field: 'v', aggregate: 'sum' })).toMatchObject({
      value: 14,
      skipped: 2
    })
    expect(shapeSingle(docs, { field: 'v', aggregate: 'avg' }).value).toBe(7)
    expect(shapeSingle(docs, { field: 'v', aggregate: 'min' }).value).toBe(4)
    expect(shapeSingle(docs, { field: 'v', aggregate: 'max' }).value).toBe(10)
    expect(shapeSingle(docs, { field: 'v', aggregate: 'latest' }).value).toBe(4)
  })

  it('keeps the exact text of a large Long', () => {
    const shape = shapeSingle([{ v: Long.fromString('9007199254740993') }], {
      field: 'v',
      aggregate: 'max'
    })
    expect(shape.exact).toBe('9007199254740993')
  })

  it('has no value without numbers', () => {
    const shape = shapeSingle([{ v: 'x' }], { field: 'v', aggregate: 'sum' })
    expect(shape.value).toBeNull()
    expect(isEmptyShape(shape)).toBe(true)
  })
})

describe('missingField', () => {
  it('names what the chart type needs', () => {
    expect(missingField(base)).toBe('date')
    expect(missingField({ ...base, type: 'scatter' })).toBe('xy')
    expect(missingField({ ...base, type: 'single' })).toBeNull()
    expect(missingField({ ...base, type: 'single', single: { field: '', aggregate: 'sum' } })).toBe(
      'number'
    )
  })
})
