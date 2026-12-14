/**
 * Prints values in MongoDB Shell syntax: used by the "Query Code" tab, the results view and
 * copy. The output can be parsed back by `parseShellField` without losing BSON types (except
 * where noted) and is valid mongosh code.
 *
 * Conventions (BSON values are recognised by `_bsontype`, never `instanceof`, because main
 * and the parser may load different copies of `bson`):
 * - ObjectId("hex"), ISODate("ISO-8601"), NumberLong("n"), NumberDecimal("n"),
 *   Timestamp({ t: n, i: n }), MinKey(), MaxKey(), Code("…"), Symbol("…"), DBRef(…).
 * - Binary: UUID("…") for subtype 4 with 16 bytes, otherwise BinData(subtype, "base64").
 * - Numbers, chosen so that re-parsing gives the same BSON type: the driver stores a JS number
 *   as Int32 when it is an integer in the int32 range, as Double otherwise. So Int32 and
 *   plain numbers print as plain numbers (`5`); a Double prints as a plain number (`1.5`,
 *   `3000000000`, `NaN`, `Infinity`) unless it would read back as an Int32, i.e. when it is
 *   integral within the int32 range or -0: then it prints as `Double(5)` / `Double(-0)`.
 * - Regular expressions: `/source/flags` literal when the parser accepts it (ES6 flags g i m
 *   u y), else `RegExp("source", "flags")` when JavaScript supports the flags (e.g. `s`),
 *   else `BSONRegExp("pattern", "options")` (mongosh only; e.g. the `x` option or PCRE-only
 *   syntax — the parser cannot read it back).
 * - Strings are JSON-escaped (plus U+2028/U+2029); keys are unquoted when they are valid
 *   identifiers (`$gt`, `_id`), quoted otherwise (`"a.b"`).
 * - `indent` > 0 prints one key/element per line with that many spaces per level; otherwise
 *   the output is on a single line: `{ a: 1, b: [1, 2] }`.
 */
import { parse as acornParse } from 'acorn'

const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const MAX_DEPTH = 200

interface BsonLike {
  _bsontype: string
}

export function formatShellValue(value: unknown, indent?: number): string {
  const width = indent !== undefined && indent > 0 ? Math.floor(indent) : 0
  return format(value, 0, width, new Set())
}

/** Quotes a string as a JSON string literal that is also safe in ES5 source. */
export function quoteShellString(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** Prints an object key: unquoted when it is a valid identifier. */
export function formatShellKey(key: string): string {
  return IDENTIFIER.test(key) ? key : quoteShellString(key)
}

/** Prints a JS number (see the number conventions above). */
export function formatShellNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return 'Infinity'
  if (value === -Infinity) return '-Infinity'
  if (Object.is(value, -0)) return '-0'
  return String(value)
}

function format(value: unknown, level: number, width: number, seen: Set<object>): string {
  switch (typeof value) {
    case 'string':
      return quoteShellString(value)
    case 'number':
      return formatShellNumber(value)
    case 'boolean':
      return String(value)
    case 'bigint':
      return `NumberLong("${value.toString()}")`
    case 'undefined':
    case 'function':
    case 'symbol':
      return 'undefined'
    default:
      break
  }
  if (value === null) return 'null'
  const object = value as object
  if (isBson(object)) return formatBson(object, level, width, seen)
  const tag = Object.prototype.toString.call(object)
  if (tag === '[object Date]') return formatDate(object as Date)
  if (tag === '[object RegExp]') {
    const regex = object as RegExp
    return formatRegex(regex.source, regex.flags)
  }
  if (object instanceof Uint8Array) return `BinData(0, "${bytesToBase64(object)}")`
  if (seen.has(object) || level > MAX_DEPTH) return '"[Circular]"'
  seen.add(object)
  try {
    if (Array.isArray(object)) {
      return wrap(
        '[',
        ']',
        object.map((item) => format(item, level + 1, width, seen)),
        level,
        width,
        false
      )
    }
    const entries = Object.entries(object).map(
      ([key, item]) => `${formatShellKey(key)}: ${format(item, level + 1, width, seen)}`
    )
    return wrap('{', '}', entries, level, width, true)
  } finally {
    seen.delete(object)
  }
}

function wrap(
  open: string,
  close: string,
  items: string[],
  level: number,
  width: number,
  spaced: boolean
): string {
  if (items.length === 0) return open + close
  if (width === 0) {
    return spaced ? `${open} ${items.join(', ')} ${close}` : `${open}${items.join(', ')}${close}`
  }
  const inner = ' '.repeat(width * (level + 1))
  const outer = ' '.repeat(width * level)
  return `${open}\n${items.map((item) => inner + item).join(',\n')}\n${outer}${close}`
}

function isBson(value: object): value is BsonLike {
  return typeof (value as Partial<BsonLike>)._bsontype === 'string'
}

function formatBson(value: BsonLike, level: number, width: number, seen: Set<object>): string {
  const v = value as unknown as Record<string, unknown> & {
    toString(encoding?: string): string
    toHexString?(): string
  }
  switch (value._bsontype) {
    case 'ObjectId':
    case 'ObjectID':
      return `ObjectId("${v.toHexString ? v.toHexString() : v.toString()}")`
    case 'Long':
      return `NumberLong("${v.toString()}")`
    case 'Int32':
      return formatShellNumber(Number(v.value))
    case 'Double':
      return formatDouble(Number(v.value))
    case 'Decimal128':
      return `NumberDecimal("${v.toString()}")`
    case 'Binary':
      return formatBinary(v)
    case 'Timestamp':
      return `Timestamp({ t: ${String(v.t)}, i: ${String(v.i)} })`
    case 'BSONRegExp':
      return formatRegex(String(v.pattern), String(v.options), true)
    case 'MinKey':
      return 'MinKey()'
    case 'MaxKey':
      return 'MaxKey()'
    case 'Code': {
      const code = quoteShellString(String(v.code))
      const scope = v.scope
      return scope ? `Code(${code}, ${format(scope, level, width, seen)})` : `Code(${code})`
    }
    case 'BSONSymbol':
    case 'Symbol':
      return `Symbol(${quoteShellString(String(v.value))})`
    case 'DBRef': {
      const args = [quoteShellString(String(v.collection)), format(v.oid, level, width, seen)]
      const fields = v.fields as Record<string, unknown> | undefined
      const hasFields = fields !== undefined && Object.keys(fields).length > 0
      if (typeof v.db === 'string' || hasFields) {
        args.push(typeof v.db === 'string' ? quoteShellString(v.db) : 'undefined')
      }
      if (hasFields) args.push(format(fields, level, width, seen))
      return `DBRef(${args.join(', ')})`
    }
    default:
      return `undefined /* unsupported BSON type ${value._bsontype} */`
  }
}

function formatDouble(value: number): string {
  const readsBackAsInt32 =
    Object.is(value, -0) || (Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX)
  return readsBackAsInt32 ? `Double(${formatShellNumber(value)})` : formatShellNumber(value)
}

function formatDate(date: Date): string {
  const time = date.getTime()
  return Number.isNaN(time) ? 'new Date(NaN)' : `ISODate("${date.toISOString()}")`
}

function formatBinary(v: { toString(encoding?: string): string } & Record<string, unknown>) {
  const subtype = Number(v.sub_type ?? 0)
  const hex = v.toString('hex')
  if (subtype === 4 && hex.length === 32) {
    return `UUID("${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}")`
  }
  return `BinData(${subtype}, "${v.toString('base64')}")`
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Escapes a pattern for use inside a /…/ literal. */
function escapeRegexSource(pattern: string): string {
  if (pattern === '') return '(?:)'
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? ''
    if (ch === '\\' && i + 1 < pattern.length) {
      const next = pattern[i + 1] ?? ''
      out += isLineTerminator(next) ? escapeLineTerminator(next) : ch + next
      i++
    } else if (ch === '/') {
      out += '\\/'
    } else if (isLineTerminator(ch)) {
      out += escapeLineTerminator(ch)
    } else {
      out += ch
    }
  }
  return out
}

function isLineTerminator(ch: string): boolean {
  return ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029'
}

function escapeLineTerminator(ch: string): string {
  switch (ch) {
    case '\n':
      return '\\n'
    case '\r':
      return '\\r'
    case '\u2028':
      return '\\u2028'
    default:
      return '\\u2029'
  }
}

function isValidJsRegex(source: string, flags: string): boolean {
  try {
    new RegExp(source, flags)
    return true
  } catch {
    return false
  }
}

/** True when the literal is accepted by the query parser (ES6 grammar). */
function isParseableLiteral(literal: string): boolean {
  try {
    acornParse(`(${literal})`, { ecmaVersion: 6 })
    return true
  } catch {
    return false
  }
}

function formatRegex(source: string, flags: string, fromBson = false): string {
  if (isValidJsRegex(source, flags)) {
    const literal = `/${fromBson ? escapeRegexSource(source) : source || '(?:)'}/${flags}`
    if (isParseableLiteral(literal)) return literal
    const args = [quoteShellString(source)]
    if (flags !== '') args.push(quoteShellString(flags))
    return `RegExp(${args.join(', ')})`
  }
  if (!fromBson) return `RegExp(${quoteShellString(source)}, ${quoteShellString(flags)})`
  return `BSONRegExp(${quoteShellString(source)}, ${quoteShellString(flags)})`
}
