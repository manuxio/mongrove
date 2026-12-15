/**
 * Typed values of the document editor and of inline editing (features/document-editing.md):
 * which BSON types can be chosen, how a value is shown in a text field, parsed back and
 * converted between types. Values are BSON values from the `bson` package (Int32, Long,
 * Double, Decimal128, ObjectId, Binary, Timestamp, BSONRegExp, MinKey, MaxKey, Code), JS
 * strings, booleans, `Date`, `null`, plain objects and arrays — never plain JS numbers.
 *
 * Type names match the keys of the renderer's `BSON_TYPE_NAMES` (results/bson-types.ts).
 *
 * BSON values are recognised by their `_bsontype` tag, never with `instanceof` (main and the
 * shell parser may load different copies of `bson`).
 */
import {
  Binary,
  BSONRegExp,
  Code,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp
} from 'bson'

/** Types offered first in the type menu (mockup 10). */
export const PRIMARY_TYPES = [
  'string',
  'int32',
  'int64',
  'double',
  'decimal128',
  'boolean',
  'date',
  'objectId',
  'null',
  'object',
  'array'
] as const

/** Types under *More types…*. */
export const MORE_TYPES = [
  'timestamp',
  'binary',
  'uuid',
  'regex',
  'minKey',
  'maxKey',
  'code'
] as const

export type EditableType = (typeof PRIMARY_TYPES)[number] | (typeof MORE_TYPES)[number]

const MENU_LABELS: Record<EditableType, string> = {
  string: 'String',
  int32: 'Int32',
  int64: 'Int64 (Long)',
  double: 'Double',
  decimal128: 'Decimal128',
  boolean: 'Boolean',
  date: 'Date',
  objectId: 'ObjectId',
  null: 'Null',
  object: 'Object',
  array: 'Array',
  timestamp: 'Timestamp',
  binary: 'Binary',
  uuid: 'UUID',
  regex: 'Regex',
  minKey: 'MinKey',
  maxKey: 'MaxKey',
  code: 'JavaScript'
}

/** Untranslated label of a type in the menu, e.g. `Int64 (Long)`. */
export function typeMenuLabel(type: EditableType): string {
  return MENU_LABELS[type]
}

const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
const UINT32_MAX = 4294967295
/** Allowed BSON regular expression options. */
const REGEX_OPTIONS = 'ilmsux'

/** The `_bsontype` tag of a BSON value, or undefined. */
export function bsonTagOf(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const tag = (value as { _bsontype?: unknown })._bsontype
  return typeof tag === 'string' ? tag : undefined
}

function isDate(value: unknown): value is Date {
  return Object.prototype.toString.call(value) === '[object Date]'
}

function isRegExp(value: unknown): value is RegExp {
  return Object.prototype.toString.call(value) === '[object RegExp]'
}

/** True for plain objects (sub-documents): not arrays, dates, regexps or BSON values. */
export function isPlainDocument(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value) || isDate(value) || isRegExp(value)) return false
  if (bsonTagOf(value) !== undefined) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

interface BinaryLike {
  sub_type: number
  length(): number
  value(asRaw?: boolean): Uint8Array | string
  toString(encoding?: string): string
}

function binaryBytes(value: unknown): Uint8Array {
  const raw = (value as { buffer?: unknown }).buffer
  const length = (value as BinaryLike).length()
  if (raw instanceof Uint8Array) return raw.subarray(0, length)
  return base64ToBytes((value as BinaryLike).toString('base64')) ?? new Uint8Array(0)
}

function isUuidBinary(value: unknown): boolean {
  const binary = value as BinaryLike
  return binary.sub_type === 4 && binary.length() === 16
}

/**
 * The editable type of a value, or null when it cannot be edited as a single value
 * (Undefined, Symbol, DBRef: shown read-only, editable only in the JSON tab).
 */
export function editableTypeOf(value: unknown): EditableType | null {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'boolean':
      return 'boolean'
    case 'number':
      // Not expected in documents (see the module comment); typed like the driver would.
      return Number.isInteger(value) &&
        value >= INT32_MIN &&
        value <= INT32_MAX &&
        !Object.is(value, -0)
        ? 'int32'
        : 'double'
    case 'bigint':
      return 'int64'
    case 'object':
      break
    default:
      return null
  }
  if (Array.isArray(value)) return 'array'
  if (isDate(value)) return 'date'
  if (isRegExp(value)) return 'regex'
  switch (bsonTagOf(value)) {
    case undefined:
      return isPlainDocument(value) ? 'object' : null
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
      return isUuidBinary(value) ? 'uuid' : 'binary'
    case 'Timestamp':
      return 'timestamp'
    case 'BSONRegExp':
      return 'regex'
    case 'MinKey':
      return 'minKey'
    case 'MaxKey':
      return 'maxKey'
    case 'Code': {
      // Code with scope (deprecated) would lose its scope in a text field.
      const scope = (value as { scope?: unknown }).scope
      return scope === null || scope === undefined ? 'code' : null
    }
    default:
      return null
  }
}

/** True for `object` and `array`: edited through their children, not a text field. */
export function isContainer(type: EditableType): boolean {
  return type === 'object' || type === 'array'
}

// ----- formatting ---------------------------------------------------------------------------

function plainNumberText(value: number): string {
  if (Object.is(value, -0)) return '-0'
  return String(value)
}

/** The number inside a plain number, Int32 or Double. */
function innerNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  const inner = (value as { value?: unknown } | null)?.value
  return typeof inner === 'number' ? inner : undefined
}

function dateText(value: Date): string {
  return Number.isNaN(value.getTime()) ? '' : value.toISOString()
}

function hexOf(value: unknown): string {
  const toHex = (value as { toHexString?: () => string }).toHexString
  return typeof toHex === 'function' ? toHex.call(value) : String(value)
}

function uuidText(value: unknown): string {
  const hex = bytesToHex(binaryBytes(value))
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function binaryText(value: unknown): string {
  const subtype = (value as BinaryLike).sub_type
  const base64 = bytesToBase64(binaryBytes(value))
  return subtype === 0 ? base64 : `${subtype}:${base64}`
}

function regexText(value: unknown): string {
  if (isRegExp(value)) return `/${value.source}/${value.flags}`
  const regex = value as { pattern?: unknown; options?: unknown }
  const pattern = typeof regex.pattern === 'string' ? regex.pattern : ''
  const options = typeof regex.options === 'string' ? regex.options : ''
  return `/${pattern}/${options}`
}

function codeText(value: unknown): string {
  const code = (value as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

function timestampText(value: unknown): string {
  const ts = value as { t?: unknown; i?: unknown }
  return `${String(ts.t)}, ${String(ts.i)}`
}

/** Text shown in the value field, e.g. `20117`, `2026-12-14T09:12:44.318Z`, `6ad1…981`. */
export function formatEditableValue(value: unknown, type: EditableType): string {
  switch (type) {
    case 'string':
      return typeof value === 'string' ? value : ''
    case 'int32':
    case 'double': {
      const inner = innerNumber(value)
      return inner === undefined ? '' : plainNumberText(inner)
    }
    case 'int64':
      return typeof value === 'bigint' ? value.toString() : String(value)
    case 'decimal128':
      return String(value)
    case 'boolean':
      return value === true ? 'true' : 'false'
    case 'date':
      return isDate(value) ? dateText(value) : ''
    case 'objectId':
      return hexOf(value)
    case 'uuid':
      return uuidText(value)
    case 'binary':
      return binaryText(value)
    case 'timestamp':
      return timestampText(value)
    case 'regex':
      return regexText(value)
    case 'code':
      return codeText(value)
    case 'null':
    case 'minKey':
    case 'maxKey':
    case 'object':
    case 'array':
      return ''
  }
}

// ----- parsing ------------------------------------------------------------------------------

/**
 * Result of parsing or converting. `code` is a key of the `documentEditor` namespace
 * (e.g. `documentEditor:invalid.int32`), with ICU variables in `values` when needed.
 */
export type TypedValueResult =
  | { ok: true; value: unknown }
  | { ok: false; code: string; values?: Record<string, string | number> }

/** Error codes (keys of the `documentEditor` namespace) of invalid values. */
export function invalidCode(type: EditableType): string {
  return `documentEditor:invalid.${type}`
}

function invalid(type: EditableType): TypedValueResult {
  return { ok: false, code: invalidCode(type) }
}

const INTEGER = /^[+-]?\d+$/
const DECIMAL_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function parseInt32(text: string): TypedValueResult {
  const trimmed = text.trim()
  if (!INTEGER.test(trimmed)) return invalid('int32')
  const n = Number(trimmed)
  if (n < INT32_MIN || n > INT32_MAX) return invalid('int32')
  return { ok: true, value: new Int32(n) }
}

function parseInt64(text: string): TypedValueResult {
  const trimmed = text.trim()
  if (!INTEGER.test(trimmed)) return invalid('int64')
  const big = BigInt(trimmed)
  if (big < INT64_MIN || big > INT64_MAX) return invalid('int64')
  return { ok: true, value: Long.fromBigInt(big) }
}

function parseDouble(text: string): TypedValueResult {
  const trimmed = text.trim()
  switch (trimmed) {
    case 'NaN':
      return { ok: true, value: new Double(NaN) }
    case 'Infinity':
    case '+Infinity':
      return { ok: true, value: new Double(Infinity) }
    case '-Infinity':
      return { ok: true, value: new Double(-Infinity) }
    default:
      break
  }
  if (!DECIMAL_NUMBER.test(trimmed)) return invalid('double')
  const n = Number(trimmed)
  // Beyond the Double range (1e400): refuse rather than store Infinity by accident.
  if (!Number.isFinite(n)) return invalid('double')
  return { ok: true, value: new Double(n) }
}

function parseDecimal128(text: string): TypedValueResult {
  const trimmed = text.trim()
  if (trimmed === '') return invalid('decimal128')
  try {
    return { ok: true, value: Decimal128.fromString(trimmed) }
  } catch {
    return invalid('decimal128')
  }
}

function parseBoolean(text: string): TypedValueResult {
  const trimmed = text.trim().toLowerCase()
  if (trimmed === 'true') return { ok: true, value: true }
  if (trimmed === 'false') return { ok: true, value: false }
  return invalid('boolean')
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i

/**
 * Parses an ISO 8601 date: `YYYY-MM-DD`, optionally with `THH:MM[:SS[.fraction]]` and an
 * offset (`Z`, `±HH`, `±HHMM`, `±HH:MM`). Without an offset the time is UTC (like
 * `ISODate()` in the shell). Fractions beyond milliseconds are truncated. Impossible dates
 * (`2026-02-30`) are refused.
 */
export function parseIsoDate(text: string): Date | null {
  const match = ISO_DATE.exec(text.trim())
  if (!match) return null
  const [, y, mo, d, h = '0', mi = '0', s = '0', fraction = '', offset] = match
  const year = Number(y)
  const month = Number(mo)
  const day = Number(d)
  const hour = Number(h)
  const minute = Number(mi)
  const second = Number(s)
  const ms = Number(fraction.slice(0, 3).padEnd(3, '0'))
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null
  const utc = new Date(0)
  utc.setUTCFullYear(year, month - 1, day)
  utc.setUTCHours(hour, minute, second, ms)
  if (utc.getUTCDate() !== day || utc.getUTCMonth() !== month - 1) return null
  let offsetMinutes = 0
  if (offset && offset.toUpperCase() !== 'Z') {
    const sign = offset.startsWith('-') ? -1 : 1
    const digits = offset.slice(1).replace(':', '')
    const oh = Number(digits.slice(0, 2))
    const om = Number(digits.slice(2) || '0')
    if (oh > 23 || om > 59) return null
    offsetMinutes = sign * (oh * 60 + om)
  }
  const time = utc.getTime() - offsetMinutes * 60_000
  return Number.isNaN(time) ? null : new Date(time)
}

function parseDate(text: string): TypedValueResult {
  const date = parseIsoDate(text)
  return date ? { ok: true, value: date } : invalid('date')
}

function parseObjectId(text: string): TypedValueResult {
  const trimmed = text.trim()
  if (!/^[0-9a-fA-F]{24}$/.test(trimmed)) return invalid('objectId')
  return { ok: true, value: ObjectId.createFromHexString(trimmed.toLowerCase()) }
}

const UUID_TEXT =
  /^\{?([0-9a-fA-F]{8})-?([0-9a-fA-F]{4})-?([0-9a-fA-F]{4})-?([0-9a-fA-F]{4})-?([0-9a-fA-F]{12})\}?$/

function parseUuid(text: string): TypedValueResult {
  const match = UUID_TEXT.exec(text.trim())
  if (!match) return invalid('uuid')
  const hex = match.slice(1).join('').toLowerCase()
  return { ok: true, value: new Binary(hexToBytes(hex), 4) }
}

function parseBinary(text: string): TypedValueResult {
  const trimmed = text.trim()
  const match = /^(?:(0x[0-9a-fA-F]{1,2}|\d{1,3})\s*:\s*)?([\s\S]*)$/.exec(trimmed)
  const subtypeText = match?.[1]
  const subtype = subtypeText === undefined ? 0 : Number(subtypeText)
  if (!Number.isInteger(subtype) || subtype < 0 || subtype > 255) return invalid('binary')
  const bytes = base64ToBytes(match?.[2] ?? '')
  if (!bytes) return invalid('binary')
  // Subtype 4 must be 16 bytes (a UUID): anything else is refused by the server.
  if (subtype === 4 && bytes.length !== 16) return invalid('binary')
  return { ok: true, value: new Binary(bytes, subtype) }
}

function parseTimestamp(text: string): TypedValueResult {
  const trimmed = text
    .trim()
    .replace(/^Timestamp\s*\(\s*([\s\S]*)\)$/, '$1')
    .trim()
    .replace(/^\{([\s\S]*)\}$/, '$1')
    .trim()
  const named = /^t\s*:\s*(\d+)\s*,\s*i\s*:\s*(\d+)$/.exec(trimmed)
  const bare = /^(\d+)\s*[,:]\s*(\d+)$/.exec(trimmed)
  const match = named ?? bare
  if (!match) return invalid('timestamp')
  const t = Number(match[1])
  const i = Number(match[2])
  if (t > UINT32_MAX || i > UINT32_MAX) return invalid('timestamp')
  return { ok: true, value: new Timestamp({ t, i }) }
}

function makeRegex(pattern: string, flags: string): TypedValueResult {
  if ([...flags].some((flag) => !REGEX_OPTIONS.includes(flag))) return invalid('regex')
  if (new Set(flags).size !== flags.length) return invalid('regex')
  return { ok: true, value: new BSONRegExp(pattern, flags) }
}

function parseRegex(text: string): TypedValueResult {
  const match = /^\/([\s\S]*)\/([A-Za-z]*)$/.exec(text.trim())
  if (!match) return invalid('regex')
  return makeRegex(match[1] ?? '', match[2] ?? '')
}

/** Parses the value field's text for a type (`"20117"` + int64 → Long 20117). */
export function parseEditableValue(text: string, type: EditableType): TypedValueResult {
  switch (type) {
    case 'string':
      return { ok: true, value: text }
    case 'int32':
      return parseInt32(text)
    case 'int64':
      return parseInt64(text)
    case 'double':
      return parseDouble(text)
    case 'decimal128':
      return parseDecimal128(text)
    case 'boolean':
      return parseBoolean(text)
    case 'date':
      return parseDate(text)
    case 'objectId':
      return parseObjectId(text)
    case 'uuid':
      return parseUuid(text)
    case 'binary':
      return parseBinary(text)
    case 'timestamp':
      return parseTimestamp(text)
    case 'regex':
      return parseRegex(text)
    case 'code':
      return { ok: true, value: new Code(text) }
    case 'null':
      return { ok: true, value: null }
    case 'minKey':
      return { ok: true, value: new MinKey() }
    case 'maxKey':
      return { ok: true, value: new MaxKey() }
    case 'object':
    case 'array':
      return invalid(type)
  }
}

// ----- conversion ---------------------------------------------------------------------------

const NUMERIC: readonly EditableType[] = ['int32', 'int64', 'double', 'decimal128']

/** Milliseconds of an integral number value (for Date conversions), or undefined. */
function integralMillis(value: unknown, from: EditableType): number | undefined {
  if (from === 'int32' || from === 'double') {
    const n = innerNumber(value)
    return n !== undefined && Number.isInteger(n) ? n : undefined
  }
  if (from === 'int64') {
    const big = BigInt(String(value))
    return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(big)
      : undefined
  }
  return undefined
}

/**
 * Converts a value to another type when possible (String "20117" → Int64 20117,
 * Int32 → Double, Date → String ISO, …); otherwise an error.
 */
export function convertValue(value: unknown, to: EditableType): TypedValueResult {
  const from = editableTypeOf(value)
  if (from === to) return { ok: true, value }
  switch (to) {
    case 'null':
    case 'minKey':
    case 'maxKey':
      return parseEditableValue('', to)
    case 'object':
      return { ok: true, value: {} }
    case 'array':
      return {
        ok: true,
        value: from === null || from === 'null' || from === 'object' ? [] : [value]
      }
    default:
      break
  }
  if (from === null) return invalid(to)
  if (to === 'string') {
    if (from === 'object' || from === 'array') return invalid(to)
    return { ok: true, value: formatEditableValue(value, from) }
  }
  if (isContainer(from) || from === 'null' || from === 'minKey' || from === 'maxKey') {
    return invalid(to)
  }
  // Special cases first, then "through the text" (format as `from`, parse as `to`).
  if (from === 'boolean' && NUMERIC.includes(to)) {
    return parseEditableValue(value === true ? '1' : '0', to)
  }
  if (to === 'boolean' && NUMERIC.includes(from)) {
    const text = formatEditableValue(value, from)
    const n = Number(text)
    if (Number.isNaN(n)) return invalid(to)
    return { ok: true, value: n !== 0 }
  }
  if (to === 'date') {
    const ms = integralMillis(value, from)
    if (ms !== undefined) return { ok: true, value: new Date(ms) }
    if (from === 'objectId') {
      const getTimestamp = (value as { getTimestamp?: () => Date }).getTimestamp
      if (typeof getTimestamp === 'function') return { ok: true, value: getTimestamp.call(value) }
    }
  }
  if (from === 'date' && (to === 'int64' || to === 'double' || to === 'decimal128')) {
    const time = (value as Date).getTime()
    if (Number.isNaN(time)) return invalid(to)
    return parseEditableValue(String(time), to)
  }
  if (from === 'uuid' && to === 'binary') {
    return { ok: true, value: new Binary(binaryBytes(value), 0) }
  }
  if (from === 'binary' && to === 'uuid') {
    const bytes = binaryBytes(value)
    return bytes.length === 16 ? { ok: true, value: new Binary(bytes, 4) } : invalid(to)
  }
  if (from === 'string' && to === 'regex' && !/^\/[\s\S]*\/[A-Za-z]*$/.test(value as string)) {
    return makeRegex(value as string, '')
  }
  return parseEditableValue(formatEditableValue(value, from), to)
}

/** Value of a new field of a type: "", Int32 0, false, new Date(), new ObjectId(), {}, []… */
export function defaultValueFor(type: EditableType): unknown {
  switch (type) {
    case 'string':
      return ''
    case 'int32':
      return new Int32(0)
    case 'int64':
      return Long.fromInt(0)
    case 'double':
      return new Double(0)
    case 'decimal128':
      return Decimal128.fromString('0')
    case 'boolean':
      return false
    case 'date':
      return new Date()
    case 'objectId':
      return new ObjectId()
    case 'null':
      return null
    case 'object':
      return {}
    case 'array':
      return []
    case 'timestamp':
      // t = 0, i = 0 is replaced by the server on insert: use the current time instead.
      return new Timestamp({ t: Math.floor(Date.now() / 1000), i: 1 })
    case 'binary':
      return new Binary(new Uint8Array(0), 0)
    case 'uuid':
      return new Binary(randomBytes(16, true), 4)
    case 'regex':
      return new BSONRegExp('', '')
    case 'minKey':
      return new MinKey()
    case 'maxKey':
      return new MaxKey()
    case 'code':
      return new Code('')
  }
}

// ----- bytes --------------------------------------------------------------------------------

function randomBytes(length: number, uuidV4: boolean): Uint8Array {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  if (uuidV4) {
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  }
  return bytes
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array | null {
  const clean = base64.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) return null
  try {
    const binary = atob(clean)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}
