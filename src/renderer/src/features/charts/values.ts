/**
 * Reading chart values from decoded documents (canonical EJSON decoded with `fromIpc`, so every
 * BSON type keeps its class). Pure functions, unit-tested.
 *
 * - Int32, Int64 (Long), Double and Decimal128 are numbers; Long and Decimal128 beyond 2^53
 *   lose precision here only (callers keep the original value for exact tooltips).
 * - Date is a time; ObjectId is a time (its timestamp) only where the caller allows it.
 * - Strings are never parsed as numbers or dates (no guessing).
 */
import { bsonTypeOf, compactValue, isContainerType, isPlainObject } from '../results/bson-types'

/** A finite number from a numeric BSON value, else null. */
export function toNumber(value: unknown): number | null {
  switch (bsonTypeOf(value)) {
    case 'int32':
    case 'double': {
      const raw = typeof value === 'number' ? value : (value as { value?: unknown }).value
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    }
    case 'int64': {
      if (typeof value === 'bigint') return Number(value)
      const long = value as { toNumber?: () => number }
      const n = typeof long.toNumber === 'function' ? long.toNumber() : Number(String(value))
      return Number.isFinite(n) ? n : null
    }
    case 'decimal128': {
      const n = Number(String(value))
      return Number.isFinite(n) ? n : null
    }
    default:
      return null
  }
}

/** Milliseconds since the epoch of a Date (or of an ObjectId's timestamp, when allowed). */
export function toTime(value: unknown, allowObjectId = false): number | null {
  const type = bsonTypeOf(value)
  if (type === 'date') {
    const time = (value as Date).getTime()
    return Number.isNaN(time) ? null : time
  }
  if (type === 'objectId' && allowObjectId) {
    const id = value as { getTimestamp?: () => Date }
    if (typeof id.getTimestamp !== 'function') return null
    const time = id.getTimestamp().getTime()
    return Number.isNaN(time) ? null : time
  }
  return null
}

/** A number or a time (scatter and histogram axes take both). */
export function toNumberOrTime(value: unknown): number | null {
  return toNumber(value) ?? toTime(value)
}

/**
 * The label of a category value: strings as they are, booleans, numbers, ObjectId (hex) and
 * dates (ISO 8601) compared as values. Null, missing values and containers have none.
 */
export function categoryOf(value: unknown): string | null {
  const type = bsonTypeOf(value)
  if (type === 'null' || type === 'undefined' || isContainerType(type)) return null
  const text = compactValue(value, type)
  return text === '' && type !== 'string' ? null : text
}

/** The exact text of a value (tooltips of Long / Decimal128 beyond 2^53). */
export function exactText(value: unknown): string {
  return compactValue(value)
}

/**
 * Every value at a dotted path, with MongoDB's array semantics: arrays met on the way are
 * traversed (`items.price` reads the price of every item) and an array at the end gives its
 * elements. A missing path gives no value.
 */
export function valuesAt(document: unknown, path: string): unknown[] {
  const out: unknown[] = []
  const walk = (value: unknown, segments: readonly string[], index: number): void => {
    if (index === segments.length) {
      if (Array.isArray(value)) out.push(...(value as unknown[]))
      else if (value !== undefined) out.push(value)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) walk(item, segments, index)
      return
    }
    if (!isPlainObject(value)) return
    const key = segments[index] as string
    if (!Object.prototype.hasOwnProperty.call(value, key)) return
    walk(value[key], segments, index + 1)
  }
  walk(document, path.split('.'), 0)
  return out
}

/** The single value at a path, or undefined when there is none or several (arrays). */
export function valueAt(document: unknown, path: string): unknown {
  const values = valuesAt(document, path)
  return values.length === 1 ? values[0] : undefined
}

/** The `_id` of a document, if any. */
export function idOf(document: unknown): unknown {
  return isPlainObject(document) ? document['_id'] : undefined
}
