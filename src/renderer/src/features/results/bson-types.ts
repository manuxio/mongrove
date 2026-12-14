/**
 * BSON type detection and value display for the data views (tree, table).
 *
 * Values come from `fromIpc` (canonical EJSON decoded with `relaxed: false`), so numbers are
 * `Int32` / `Double` / `Long` instances and every BSON type keeps its class. Detection uses
 * the `_bsontype` tag, which survives bundling and duplicate `bson` copies, plus JS types for
 * plain values.
 *
 * Document values keep their exact format (PROJECT.md §10): dates as ISO 8601, numbers
 * without thousands separators. These helpers never go through `Intl`.
 */

/** BSON type names shown in the Type column. Not translated (PROJECT.md §10). */
export const BSON_TYPE_NAMES = {
  objectId: 'ObjectId',
  string: 'String',
  int32: 'Int32',
  int64: 'Int64',
  double: 'Double',
  decimal128: 'Decimal128',
  date: 'Date',
  boolean: 'Boolean',
  null: 'Null',
  undefined: 'Undefined',
  binary: 'Binary',
  uuid: 'UUID',
  timestamp: 'Timestamp',
  regex: 'Regex',
  minKey: 'MinKey',
  maxKey: 'MaxKey',
  code: 'Code',
  symbol: 'Symbol',
  dbRef: 'DBRef',
  object: 'Object',
  array: 'Array',
  document: 'Document'
} as const

export type BsonType = keyof typeof BSON_TYPE_NAMES

/** Colour group used to style a value (mockups 01 and 02). */
export type ValueTone =
  'objectId' | 'string' | 'number' | 'boolean' | 'date' | 'null' | 'other' | 'container'

interface Tagged {
  _bsontype?: unknown
}

function bsonTag(value: object): string | undefined {
  const tag = (value as Tagged)._bsontype
  return typeof tag === 'string' ? tag : undefined
}

/** True for plain objects (sub-documents), false for arrays, BSON values, dates… */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value) || value instanceof Date || bsonTag(value) !== undefined) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Detects the BSON type of a decoded value. Sub-documents are `object` (roots: see callers). */
export function bsonTypeOf(value: unknown): BsonType {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'boolean':
      return 'boolean'
    case 'undefined':
      return 'undefined'
    case 'bigint':
      return 'int64'
    case 'number':
      return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
        ? 'int32'
        : 'double'
    case 'object':
      break
    default:
      return 'object'
  }
  if (Array.isArray(value)) return 'array'
  if (value instanceof Date) return 'date'
  if (value instanceof RegExp) return 'regex'
  switch (bsonTag(value)) {
    case 'ObjectId':
    case 'ObjectID':
      return 'objectId'
    case 'Int32':
      return 'int32'
    case 'Long':
      return 'int64'
    case 'Double':
      return 'double'
    case 'Decimal128':
      return 'decimal128'
    case 'Binary':
      return (value as { sub_type?: unknown }).sub_type === 4 ? 'uuid' : 'binary'
    case 'Timestamp':
      return 'timestamp'
    case 'BSONRegExp':
      return 'regex'
    case 'MinKey':
      return 'minKey'
    case 'MaxKey':
      return 'maxKey'
    case 'Code':
      return 'code'
    case 'BSONSymbol':
    case 'Symbol':
      return 'symbol'
    case 'DBRef':
      return 'dbRef'
    default:
      return 'object'
  }
}

export function isContainerType(type: BsonType): boolean {
  return type === 'object' || type === 'array' || type === 'document'
}

export function toneOf(type: BsonType): ValueTone {
  switch (type) {
    case 'objectId':
      return 'objectId'
    case 'string':
    case 'regex':
    case 'symbol':
      return 'string'
    case 'int32':
    case 'int64':
    case 'double':
    case 'decimal128':
    case 'timestamp':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'date':
      return 'date'
    case 'null':
    case 'undefined':
    case 'minKey':
    case 'maxKey':
      return 'null'
    case 'object':
    case 'array':
    case 'document':
      return 'container'
    default:
      return 'other'
  }
}

/** Number of fields (objects) or elements (arrays) of a container value. */
export function childCount(value: unknown): number {
  if (Array.isArray(value)) return value.length
  if (value !== null && typeof value === 'object') return Object.keys(value).length
  return 0
}

/** Longest text shown for a single value; the full value is still copied. */
export const MAX_DISPLAY_LENGTH = 1000

function clip(text: string, max = MAX_DISPLAY_LENGTH): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function hexOf(value: unknown): string {
  const toHex = (value as { toHexString?: () => string }).toHexString
  return typeof toHex === 'function' ? toHex.call(value) : String(value)
}

function plainNumberText(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value)
}

function numberText(value: unknown): string {
  if (typeof value === 'number') return plainNumberText(value)
  if (typeof value === 'bigint') return String(value)
  if (value !== null && typeof value === 'object') {
    const inner = (value as { value?: unknown }).value
    if (typeof inner === 'number') return plainNumberText(inner)
  }
  return String(value)
}

function dateText(value: Date): string {
  const time = value.getTime()
  return Number.isNaN(time) ? String(time) : value.toISOString()
}

function uuidText(value: unknown): string {
  const binary = value as { toUUID?: () => { toHexString: (dashes?: boolean) => string } }
  try {
    if (typeof binary.toUUID === 'function') return binary.toUUID().toHexString(true)
  } catch {
    // Subtype 4 with a length other than 16 bytes: fall back to the base64 form.
  }
  return binaryBase64(value)
}

function binaryBase64(value: unknown): string {
  const binary = value as { toString?: (encoding: string) => string }
  return typeof binary.toString === 'function' ? binary.toString('base64') : ''
}

function regexText(value: unknown): string {
  if (value instanceof RegExp) return `/${value.source}/${value.flags}`
  const regex = value as { pattern?: string; options?: string }
  return `/${regex.pattern ?? ''}/${regex.options ?? ''}`
}

function timestampText(value: unknown): string {
  const ts = value as { t?: unknown; i?: unknown }
  return `Timestamp({ t: ${String(ts.t)}, i: ${String(ts.i)} })`
}

/**
 * A scalar value in shell syntax as shown in the tree view (mockup 01): `ObjectId("…")`,
 * `"text"`, `10482`, `NumberDecimal("0.0412")`, dates as bare ISO 8601. Containers return an
 * empty string (callers show a `{ n fields }` summary instead).
 */
export function displayValue(value: unknown, type: BsonType = bsonTypeOf(value)): string {
  switch (type) {
    case 'objectId':
      return `ObjectId("${hexOf(value)}")`
    case 'string':
      return clip(JSON.stringify(value))
    case 'int32':
    case 'double':
      return numberText(value)
    case 'int64':
      return `NumberLong("${numberText(value)}")`
    case 'decimal128':
      return `NumberDecimal("${String(value)}")`
    case 'date':
      return dateText(value as Date)
    case 'boolean':
      return String(value)
    case 'null':
      return 'null'
    case 'undefined':
      return 'undefined'
    case 'binary':
      return clip(
        `BinData(${String((value as { sub_type?: unknown }).sub_type)}, "${binaryBase64(value)}")`
      )
    case 'uuid':
      return `UUID("${uuidText(value)}")`
    case 'timestamp':
      return timestampText(value)
    case 'regex':
      return clip(regexText(value))
    case 'minKey':
      return 'MinKey()'
    case 'maxKey':
      return 'MaxKey()'
    case 'code':
      return clip(`Code(${JSON.stringify((value as { code?: unknown }).code ?? '')})`)
    case 'symbol':
      return clip(`Symbol(${JSON.stringify(String((value as { value?: unknown }).value))})`)
    case 'dbRef': {
      const ref = value as { collection?: unknown; oid?: unknown }
      const oid = ref.oid
      return `DBRef(${JSON.stringify(String(ref.collection))}, ${displayValue(oid)})`
    }
    default:
      return ''
  }
}

/**
 * A compact scalar for table cells (mockup 02): strings without quotes, ObjectId as hex,
 * numbers and dates as they are. Still exact: nothing is rounded or localised.
 */
export function compactValue(value: unknown, type: BsonType = bsonTypeOf(value)): string {
  switch (type) {
    case 'objectId':
      return hexOf(value)
    case 'string':
      return clip(String(value), 300)
    case 'int64':
      return numberText(value)
    case 'decimal128':
      return String(value)
    case 'uuid':
      return uuidText(value)
    default:
      return clip(displayValue(value, type), 300)
  }
}
