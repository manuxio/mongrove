/**
 * CSV cells ↔ BSON values (features/import-export.md, "CSV values" and "Import parsing").
 * Export: dotted paths of documents and the text of each value. Import: dotted headers back
 * to sub-documents and, with type detection, cell text to BSON values.
 */
import { Double, EJSON, Int32, Long, ObjectId, type Document } from 'bson'
import type { CsvDateFormat } from '@shared/types/import-export'

interface BsonLike {
  _bsontype: string
}

function bsonTypeOf(value: object): string | undefined {
  const type = (value as Partial<BsonLike>)._bsontype
  return typeof type === 'string' ? type : undefined
}

/** A sub-document to walk into: a plain object, not an array, date or BSON value. */
export function isPlainDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null) return false
  if (Array.isArray(value) || value instanceof Date || value instanceof RegExp) return false
  return bsonTypeOf(value) === undefined
}

/**
 * Field paths of a document in order of appearance. With `flatten`, non-empty
 * sub-documents become dotted paths; arrays and everything else are leaves.
 */
export function documentPaths(document: Document, flatten: boolean, prefix = ''): string[] {
  const paths: string[] = []
  for (const key of Object.keys(document)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    const value: unknown = document[key]
    if (flatten && isPlainDocument(value) && Object.keys(value).length > 0) {
      paths.push(...documentPaths(value, true, path))
    } else {
      paths.push(path)
    }
  }
  return paths
}

/** Union of the paths of several documents, in order of first appearance. */
export function collectPaths(documents: readonly Document[], flatten: boolean): string[] {
  const seen = new Set<string>()
  for (const document of documents) {
    for (const path of documentPaths(document, flatten)) seen.add(path)
  }
  return [...seen]
}

/** The value at a dotted path (through sub-documents only), or undefined. */
export function valueAtPath(document: Document, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(document, path)) return document[path]
  let current: unknown = document
  for (const part of path.split('.')) {
    if (!isPlainDocument(current) || !Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined
    }
    current = current[part]
  }
  return current
}

function relaxedJson(value: unknown): string {
  return EJSON.stringify(value, { relaxed: true })
}

function dateText(date: Date, format: CsvDateFormat): string {
  const time = date.getTime()
  if (Number.isNaN(time)) return ''
  return format === 'iso' ? date.toISOString() : String(time)
}

interface BinaryLike {
  sub_type: number
  length(): number
  toString(encoding: 'base64' | 'hex'): string
  toUUID(): { toHexString(includeDashes?: boolean): string }
}

/** Text of one CSV cell (see the feature file for the rules). */
export function cellText(value: unknown, dates: CsvDateFormat): string {
  if (value === null || value === undefined) return ''
  switch (typeof value) {
    case 'string':
      return value
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
    case 'bigint':
      return String(value)
    case 'object':
      break
    default:
      return ''
  }
  if (value instanceof Date) return dateText(value, dates)
  if (value instanceof RegExp) return String(value)
  if (Array.isArray(value) || isPlainDocument(value)) return relaxedJson(value)
  switch (bsonTypeOf(value)) {
    case 'ObjectId':
      return (value as ObjectId).toHexString()
    case 'Int32':
    case 'Double':
      return String((value as Int32 | Double).value)
    case 'Long':
    case 'Decimal128':
      return (value as Long).toString()
    case 'Binary': {
      const binary = value as unknown as BinaryLike
      if (binary.sub_type === 4 && binary.length() === 16) return binary.toUUID().toHexString(true)
      return binary.toString('base64')
    }
    case 'BSONRegExp': {
      const regex = value as { pattern: string; options: string }
      return `/${regex.pattern}/${regex.options}`
    }
    case 'BSONSymbol':
      return String((value as { value: unknown }).value)
    default:
      return relaxedJson(value)
  }
}

const INTEGER = /^-?(0|[1-9]\d*)$/
const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/
const OBJECT_ID = /^[0-9a-fA-F]{24}$/
const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n

/**
 * A CSV cell with type detection: integers become Int32 (Long when larger), decimals
 * Double, `true` / `false` booleans, `null` null, ISO 8601 dates Date, 24-hex texts
 * ObjectId, `{…}` / `[…]` Extended JSON; anything else (and invalid candidates) stays text.
 * Numbers with leading zeros ("007") stay text.
 */
export function inferCell(text: string): unknown {
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null') return null
  if (INTEGER.test(text)) {
    const big = BigInt(text)
    if (big >= BigInt(INT32_MIN) && big <= BigInt(INT32_MAX)) return new Int32(Number(text))
    if (big >= INT64_MIN && big <= INT64_MAX) return Long.fromBigInt(big)
    return new Double(Number(text))
  }
  if (DECIMAL.test(text)) {
    const number = Number(text)
    if (Number.isFinite(number)) return new Double(number)
    return text
  }
  if (ISO_DATE.test(text)) {
    const date = new Date(text.length === 10 ? `${text}T00:00:00Z` : text)
    if (!Number.isNaN(date.getTime())) return date
    return text
  }
  if (OBJECT_ID.test(text)) return ObjectId.createFromHexString(text.toLowerCase())
  const first = text[0]
  const last = text[text.length - 1]
  if ((first === '{' && last === '}') || (first === '[' && last === ']')) {
    try {
      return EJSON.parse(text, { relaxed: false }) as unknown
    } catch {
      return text
    }
  }
  return text
}

/** Defines an own enumerable property (safe for names such as `__proto__`). */
function define(target: Document, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
}

/**
 * Sets a dotted path in a document, creating sub-documents. A scalar met on the way is
 * replaced by a sub-document (the later column wins).
 */
export function setPath(document: Document, path: string, value: unknown): void {
  const parts = path.split('.')
  if (parts.some((part) => part === '')) {
    define(document, path, value)
    return
  }
  let current = document
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i] as string
    const next: unknown = Object.prototype.hasOwnProperty.call(current, part)
      ? current[part]
      : undefined
    if (isPlainDocument(next)) {
      current = next
    } else {
      const created: Document = {}
      define(current, part, created)
      current = created
    }
  }
  define(current, parts[parts.length - 1] as string, value)
}
