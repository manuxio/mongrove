import type { Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import {
  SCHEMA_HISTOGRAM_BINS,
  SCHEMA_HISTOGRAM_VALUES,
  SCHEMA_TOP_VALUE_LENGTH,
  SCHEMA_TOP_VALUES,
  type AnalyzedField,
  type ArraySummary,
  type Histogram,
  type HistogramBin,
  type SchemaTypeShare,
  type StringSummary
} from '@shared/types/schema-analysis'
import { bsonToNumber } from '../query/bson-number'
import { DistinctCounter } from './cardinality'
import { SCHEMA_MAX_DEPTH, SCHEMA_MAX_PATHS, bsonTypeName, isPlainDocument } from './schema-service'

/** Values kept per field for a histogram; more are replaced at random (reservoir sampling). */
export const RESERVOIR_SIZE = SCHEMA_HISTOGRAM_VALUES
/** Distinct strings counted per field for the top values. */
export const STRING_KEYS_PER_FIELD = 1_000
/** Distinct strings counted over every field together (memory bound). */
export const STRING_KEYS_TOTAL = 200_000

const NUMBER_TYPES = new Set(['int', 'long', 'double', 'decimal'])

/** A fixed-size uniform random subset of a stream of numbers (algorithm R). */
export class Reservoir {
  readonly values: number[] = []
  seen = 0

  constructor(
    private readonly capacity: number = RESERVOIR_SIZE,
    private readonly random: () => number = Math.random
  ) {}

  add(value: number): void {
    this.seen += 1
    if (this.values.length < this.capacity) {
      this.values.push(value)
      return
    }
    const slot = Math.floor(this.random() * this.seen)
    if (slot < this.capacity) this.values[slot] = value
  }
}

/**
 * Equal-width bars between `min` and `max` from the kept values, scaled to `total`. Integer
 * data with a small range gets one bar per value.
 */
export function buildHistogram(
  reservoir: Reservoir,
  min: number,
  max: number,
  options: { integers?: boolean; bins?: number } = {}
): Histogram {
  const values = reservoir.values
  const total = reservoir.seen
  const approximate = values.length < total
  if (values.length === 0) return { bins: [], approximate }
  if (min === max) return { bins: [{ from: min, to: max, count: total }], approximate }
  const binCount = options.bins ?? SCHEMA_HISTOGRAM_BINS
  const span = max - min
  const perValue = options.integers === true && span + 1 <= binCount
  const count = perValue ? span + 1 : binCount
  const width = perValue ? 1 : span / count
  const counts = new Array<number>(count).fill(0)
  for (const value of values) {
    const index = Math.min(count - 1, Math.max(0, Math.floor((value - min) / width)))
    counts[index] = (counts[index] ?? 0) + 1
  }
  const scale = total / values.length
  const bins: HistogramBin[] = counts.map((c, i) => ({
    from: min + i * width,
    to: perValue ? min + (i + 1) * width : i === count - 1 ? max : min + (i + 1) * width,
    count: approximate ? Math.round(c * scale) : c
  }))
  return { bins, approximate }
}

interface Extreme {
  key: number
  value: unknown
}

interface RangeAccumulator {
  count: number
  min: Extreme | null
  max: Extreme | null
  reservoir: Reservoir
  integers: boolean
}

interface ObjectIdAccumulator {
  count: number
  min: string
  max: string
  minValue: unknown
  maxValue: unknown
  times: RangeAccumulator
}

interface StringAccumulator {
  count: number
  minLength: number
  maxLength: number
  counts: Map<string, { count: number; truncated: boolean }>
  exact: boolean
}

interface ArrayAccumulator {
  count: number
  minLength: number
  maxLength: number
  totalLength: number
  elementTypes: Map<string, number>
}

interface FieldAccumulator {
  documents: number
  values: number
  types: Map<string, number>
  distinct: DistinctCounter
  numbers?: RangeAccumulator
  dates?: RangeAccumulator
  objectIds?: ObjectIdAccumulator
  strings?: StringAccumulator
  booleans?: { trueCount: number; falseCount: number }
  arrays?: ArrayAccumulator
}

function newRange(integers: boolean): RangeAccumulator {
  return { count: 0, min: null, max: null, reservoir: new Reservoir(), integers }
}

function addToRange(range: RangeAccumulator, key: number, value: unknown, integer: boolean): void {
  range.count += 1
  if (!integer) range.integers = false
  if (range.min === null || key < range.min.key) range.min = { key, value }
  if (range.max === null || key > range.max.key) range.max = { key, value }
  range.reservoir.add(key)
}

function hexOf(value: unknown): string {
  const id = value as { toHexString?: () => string }
  return typeof id.toHexString === 'function' ? id.toHexString() : String(value)
}

function bytesKey(value: unknown): string {
  const binary = value as { buffer?: Uint8Array; sub_type?: number }
  const bytes = binary.buffer instanceof Uint8Array ? binary.buffer : new Uint8Array()
  let hex = ''
  for (const byte of bytes.subarray(0, 64)) hex += byte.toString(16).padStart(2, '0')
  return `${binary.sub_type ?? 0}:${bytes.length}:${hex}`
}

/** A key that equal scalar values share; null for documents and arrays (not counted). */
export function distinctKey(type: string, value: unknown): string | null {
  switch (type) {
    case 'object':
    case 'array':
      return null
    case 'string':
      return `s${value as string}`
    case 'int':
    case 'long':
    case 'double':
      return `n${bsonToNumber(value) ?? String(value)}`
    case 'decimal':
      return `n${String(value)}`
    case 'date':
      return `d${(value as Date).getTime()}`
    case 'objectId':
      return `o${hexOf(value)}`
    case 'bool':
      return `b${String(value)}`
    case 'null':
    case 'undefined':
    case 'minKey':
    case 'maxKey':
      return type
    case 'binData':
      return `x${bytesKey(value)}`
    default:
      return `${type}:${JSON.stringify(toIpc(value))}`
  }
}

function shares(map: Map<string, number>): SchemaTypeShare[] {
  return [...map.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1))
}

function rangeSummary(range: RangeAccumulator): {
  count: number
  min: ReturnType<typeof toIpc>
  max: ReturnType<typeof toIpc>
  histogram: Histogram
} | null {
  if (!range.min || !range.max) return null
  return {
    count: range.count,
    min: toIpc(range.min.value),
    max: toIpc(range.max.value),
    histogram: buildHistogram(range.reservoir, range.min.key, range.max.key, {
      integers: range.integers
    })
  }
}

/**
 * Summarises sampled documents per field path (features/schema-analysis.md): presence, types,
 * distinct values, and per type ranges, histograms, string lengths and top values, array
 * lengths. Arrays are walked through without indexes (`items.sku`), like the autocompletion
 * sample. Memory is bounded: paths (`SCHEMA_MAX_PATHS`), histogram values per field, distinct
 * strings per field and overall; documents are never kept.
 */
export class SchemaAnalyzer {
  private readonly paths = new Map<string, FieldAccumulator>()
  private documents = 0
  private stringKeys = 0
  truncated = false

  get sampled(): number {
    return this.documents
  }

  add(document: Document): void {
    this.documents += 1
    const seen = new Set<string>()
    this.walkDocument(document, '', 0, seen)
    for (const path of seen) {
      const field = this.paths.get(path)
      if (field) field.documents += 1
    }
  }

  fields(): AnalyzedField[] {
    return [...this.paths.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, field]) => this.summary(path, field))
  }

  private walkDocument(document: Document, prefix: string, depth: number, seen: Set<string>): void {
    for (const [key, value] of Object.entries(document)) {
      this.record(prefix === '' ? key : `${prefix}.${key}`, value, depth, seen)
    }
  }

  private record(path: string, value: unknown, depth: number, seen: Set<string>): void {
    let field = this.paths.get(path)
    if (!field) {
      if (this.paths.size >= SCHEMA_MAX_PATHS) {
        this.truncated = true
        return
      }
      field = { documents: 0, values: 0, types: new Map(), distinct: new DistinctCounter() }
      this.paths.set(path, field)
    }
    seen.add(path)
    const type = bsonTypeName(value)
    field.values += 1
    field.types.set(type, (field.types.get(type) ?? 0) + 1)
    const key = distinctKey(type, value)
    if (key !== null) field.distinct.add(key)
    this.summarise(field, type, value)
    if (depth + 1 >= SCHEMA_MAX_DEPTH) return
    if (isPlainDocument(value)) {
      this.walkDocument(value, path, depth + 1, seen)
    } else if (Array.isArray(value)) {
      for (const element of value) {
        if (isPlainDocument(element)) this.walkDocument(element, path, depth + 1, seen)
      }
    }
  }

  private summarise(field: FieldAccumulator, type: string, value: unknown): void {
    if (NUMBER_TYPES.has(type)) {
      const n = bsonToNumber(value)
      if (n === undefined) return // NaN and infinities: counted as a type, not in the range.
      field.numbers ??= newRange(true)
      addToRange(field.numbers, n, value, type !== 'double' && type !== 'decimal')
      return
    }
    switch (type) {
      case 'date': {
        const ms = (value as Date).getTime()
        if (Number.isNaN(ms)) return
        field.dates ??= newRange(false)
        addToRange(field.dates, ms, value, false)
        return
      }
      case 'objectId': {
        const hex = hexOf(value)
        const time = (value as { getTimestamp?: () => Date }).getTimestamp?.().getTime()
        const ids = (field.objectIds ??= {
          count: 0,
          min: hex,
          max: hex,
          minValue: value,
          maxValue: value,
          times: newRange(false)
        })
        ids.count += 1
        if (hex < ids.min) {
          ids.min = hex
          ids.minValue = value
        }
        if (hex > ids.max) {
          ids.max = hex
          ids.maxValue = value
        }
        if (time !== undefined && !Number.isNaN(time)) addToRange(ids.times, time, value, false)
        return
      }
      case 'string':
        this.addString(field, value as string)
        return
      case 'bool': {
        const bools = (field.booleans ??= { trueCount: 0, falseCount: 0 })
        if (value === true) bools.trueCount += 1
        else bools.falseCount += 1
        return
      }
      case 'array': {
        const elements = value as unknown[]
        const arrays = (field.arrays ??= {
          count: 0,
          minLength: elements.length,
          maxLength: elements.length,
          totalLength: 0,
          elementTypes: new Map<string, number>()
        })
        arrays.count += 1
        arrays.minLength = Math.min(arrays.minLength, elements.length)
        arrays.maxLength = Math.max(arrays.maxLength, elements.length)
        arrays.totalLength += elements.length
        for (const element of elements) {
          const elementType = bsonTypeName(element)
          arrays.elementTypes.set(elementType, (arrays.elementTypes.get(elementType) ?? 0) + 1)
        }
        return
      }
      default:
        return
    }
  }

  private addString(field: FieldAccumulator, text: string): void {
    const strings = (field.strings ??= {
      count: 0,
      minLength: text.length,
      maxLength: text.length,
      counts: new Map<string, { count: number; truncated: boolean }>(),
      exact: true
    })
    strings.count += 1
    strings.minLength = Math.min(strings.minLength, text.length)
    strings.maxLength = Math.max(strings.maxLength, text.length)
    const truncated = text.length > SCHEMA_TOP_VALUE_LENGTH
    const key = truncated ? text.slice(0, SCHEMA_TOP_VALUE_LENGTH) : text
    const entry = strings.counts.get(key)
    if (entry) {
      entry.count += 1
      if (truncated) entry.truncated = true
      return
    }
    if (strings.counts.size >= STRING_KEYS_PER_FIELD || this.stringKeys >= STRING_KEYS_TOTAL) {
      strings.exact = false
      return
    }
    this.stringKeys += 1
    strings.counts.set(key, { count: 1, truncated })
  }

  private summary(path: string, field: FieldAccumulator): AnalyzedField {
    const result: AnalyzedField = {
      path,
      count: field.documents,
      values: field.values,
      types: shares(field.types),
      distinct: field.distinct.count(),
      distinctEstimated: field.distinct.estimated
    }
    const numbers = field.numbers && rangeSummary(field.numbers)
    if (numbers) result.numbers = numbers
    const dates = field.dates && rangeSummary(field.dates)
    if (dates) result.dates = dates
    if (field.objectIds) {
      const ids = field.objectIds
      const times = rangeSummary(ids.times)
      result.objectIds = {
        count: ids.count,
        min: toIpc(ids.minValue),
        max: toIpc(ids.maxValue),
        firstTime: new Date(ids.times.min?.key ?? 0).toISOString(),
        lastTime: new Date(ids.times.max?.key ?? 0).toISOString(),
        histogram: times?.histogram ?? { bins: [], approximate: false }
      }
    }
    if (field.strings) result.strings = stringSummary(field.strings)
    if (field.booleans) result.booleans = { ...field.booleans }
    if (field.arrays) result.arrays = arraySummary(field.arrays)
    return result
  }
}

function stringSummary(strings: StringAccumulator): StringSummary {
  const top = [...strings.counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, SCHEMA_TOP_VALUES)
    .map(([value, entry]) =>
      entry.truncated
        ? { value, count: entry.count, truncated: true }
        : {
            value,
            count: entry.count
          }
    )
  return {
    count: strings.count,
    minLength: strings.minLength,
    maxLength: strings.maxLength,
    top,
    exact: strings.exact
  }
}

function arraySummary(arrays: ArrayAccumulator): ArraySummary {
  return {
    count: arrays.count,
    minLength: arrays.minLength,
    maxLength: arrays.maxLength,
    averageLength: arrays.count > 0 ? arrays.totalLength / arrays.count : 0,
    elementTypes: shares(arrays.elementTypes)
  }
}
