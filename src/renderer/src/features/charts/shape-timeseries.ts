/**
 * Time series (features/query-charts.md): X a date (or an ObjectId's timestamp), Y the count
 * of documents or a numeric field; one point per document or time buckets with an aggregate;
 * optionally split by a category (top 8 + *Other*).
 */
import { accumulate, aggregateValue, createAccumulator, type Accumulator } from './accumulator'
import { planCategories, sampleEvery } from './categories'
import type { TimeSeriesSettings, TimeZoneMode } from './settings'
import { MAX_POINTS, SPLIT_TOP, type TimeSeries, type TimeSeriesShape } from './shape-types'
import { autoBucket, bucketStart, nextBucket, type BucketUnit } from './time-buckets'
import { bsonTypeOf } from '../results/bson-types'
import { categoryOf, exactText, toNumber, toTime, valueAt } from './values'

/** Buckets filled with zeros between the first and the last (count and sum only). */
const MAX_FILLED_BUCKETS = 5_000

interface Row {
  time: number
  value: number | null
  exact?: string
  label: string | null
  doc: number
}

/** Long / Decimal128 values that a JS number cannot hold exactly. */
function inexact(value: unknown, n: number): string | undefined {
  const type = bsonTypeOf(value)
  if ((type === 'int64' || type === 'decimal128') && !Number.isSafeInteger(n)) {
    const text = exactText(value)
    return text === String(n) ? undefined : text
  }
  return undefined
}

export function shapeTimeSeries(
  documents: readonly unknown[],
  settings: TimeSeriesSettings,
  zone: TimeZoneMode
): TimeSeriesShape {
  const byValue = settings.y !== ''
  const rows: Row[] = []
  documents.forEach((document, doc) => {
    const time = toTime(valueAt(document, settings.x), true)
    if (time === null) return
    let value: number | null = null
    let exact: string | undefined
    if (byValue) {
      const raw = valueAt(document, settings.y)
      value = toNumber(raw)
      if (value === null) return
      exact = inexact(raw, value)
    }
    const label = settings.splitBy === '' ? '' : categoryOf(valueAt(document, settings.splitBy))
    rows.push({ time, value, label, doc, ...(exact ? { exact } : {}) })
  })
  const skipped = documents.length - rows.length

  // Series: one, or the top categories then Other.
  const plan =
    settings.splitBy === ''
      ? { top: [''], hasOther: false }
      : planCategories(
          rows.map((row) => row.label),
          SPLIT_TOP
        )
  const keyOf = (row: Row): string =>
    row.label !== null && plan.top.includes(row.label) ? row.label : '\0other'
  const keys = [...plan.top, ...(plan.hasOther ? ['\0other'] : [])]
  const groups = new Map<string, Row[]>(keys.map((key) => [key, []]))
  for (const row of rows) groups.get(keyOf(row))?.push(row)

  const unit: BucketUnit | null =
    settings.bucket === 'none' && byValue
      ? null
      : settings.bucket === 'none' || settings.bucket === 'auto'
        ? autoBucket(
            rows.reduce((min, row) => Math.min(min, row.time), Infinity),
            rows.reduce((max, row) => Math.max(max, row.time), -Infinity)
          )
        : settings.bucket

  let sampled = false
  const series: TimeSeries[] = keys.map((key) => {
    const group = groups.get(key) ?? []
    const base = { name: key === '\0other' ? '' : key, other: key === '\0other' }
    if (unit === null) {
      const sorted = [...group].sort((a, b) => a.time - b.time)
      const kept = sampleEvery(sorted, Math.max(1, Math.floor(MAX_POINTS / keys.length)))
      if (kept.length < sorted.length) sampled = true
      const exact = kept.map((row) => row.exact)
      return {
        ...base,
        points: kept.map((row): [number, number | null] => [row.time, row.value]),
        docs: kept.map((row) => row.doc),
        ...(exact.some((text) => text !== undefined) ? { exact } : {})
      }
    }
    return { ...base, points: bucketPoints(group, unit, zone, settings, byValue) }
  })

  return {
    kind: 'timeseries',
    series: rows.length === 0 ? [] : series,
    bucket: unit,
    sampled,
    plotted: rows.length,
    skipped
  }
}

function bucketPoints(
  rows: readonly Row[],
  unit: BucketUnit,
  zone: TimeZoneMode,
  settings: TimeSeriesSettings,
  byValue: boolean
): [number, number | null][] {
  const buckets = new Map<number, Accumulator>()
  for (const row of rows) {
    const start = bucketStart(row.time, unit, zone)
    let acc = buckets.get(start)
    if (!acc) {
      acc = createAccumulator()
      buckets.set(start, acc)
    }
    accumulate(acc, row.value)
  }
  const starts = [...buckets.keys()].sort((a, b) => a - b)
  const aggregate = byValue ? settings.aggregate : 'count'
  const fill = aggregate === 'count' || aggregate === 'sum'
  const first = starts[0]
  const last = starts[starts.length - 1]
  const all: number[] = []
  if (fill && first !== undefined && last !== undefined) {
    for (
      let t = first;
      t <= last && all.length <= MAX_FILLED_BUCKETS;
      t = nextBucket(t, unit, zone)
    ) {
      all.push(t)
    }
  }
  const timeline = all.length > 0 && all.length <= MAX_FILLED_BUCKETS ? all : starts
  return timeline.map((start): [number, number | null] => {
    const acc = buckets.get(start)
    return [start, acc ? aggregateValue(acc, aggregate, byValue) : fill ? 0 : null]
  })
}
