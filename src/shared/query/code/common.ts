/**
 * Shared pieces of the Query Code generators (Node.js, Python, PHP, C#, Java, Rust, Go, C
 * and C++; see `features/query-code-languages.md`): parsing of the query fields, a small
 * pretty-printer for nested literals and helpers for BSON values.
 *
 * BSON values are recognised by `_bsontype`, never `instanceof` (same rule as
 * `shell-format.ts`): main and the parser may load different copies of `bson`.
 */
import type { QueryText } from '../../types/query'
import { parseShellField, type ShellFieldKind } from '../parse-shell'

export interface CodeTarget {
  database: string
  collection: string
}

/**
 * Comments written into the generated code. They are user-visible text, so the caller passes
 * them already translated.
 */
export interface CodeComments {
  /** Above the placeholder connection string, e.g. "Replace with your connection string." */
  connectionString: string
  /** When a field does not parse, e.g. "The query has a syntax error: …". */
  invalidField: (field: ShellFieldKind) => string
}

/** A parsed field: a value, `invalid` when it does not parse, `omitted` when empty. */
export type ParsedField =
  { state: 'value'; value: Record<string, unknown> } | { state: 'invalid' } | { state: 'omitted' }

export interface ParsedQuery {
  /** Never `omitted`: an empty filter is `{}`. */
  filter: ParsedField
  projection: ParsedField
  sort: ParsedField
  skip: number | null
  limit: number | null
}

function parseField(text: string, kind: ShellFieldKind, omitEmpty: boolean): ParsedField {
  const result = parseShellField(text, kind)
  if (!result.ok) return { state: 'invalid' }
  const value = result.value as Record<string, unknown>
  if (omitEmpty && Object.keys(value).length === 0) return { state: 'omitted' }
  return { state: 'value', value }
}

function positiveInteger(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null
}

export function parseQuery(query: QueryText): ParsedQuery {
  return {
    filter: parseField(query.filter, 'filter', false),
    projection: parseField(query.projection, 'projection', true),
    sort: parseField(query.sort, 'sort', true),
    skip: positiveInteger(query.skip),
    limit: positiveInteger(query.limit)
  }
}

/** A comment's text on a single line (generated code uses line comments). */
export function commentText(text: string): string {
  return text.replace(/[\r\n\u2028\u2029]+/g, ' ').trim()
}

// ---------------------------------------------------------------------------------------------
// Pretty-printer

/** A literal: an atom (single line) or a bracketed list of items. */
export type CodeNode = string | CodeList

export interface CodeList {
  open: string
  close: string
  items: CodeItem[]
  /** Spaces inside the brackets when printed on one line: `{ a: 1 }`. */
  pad: boolean
}

export interface CodeItem {
  /** Printed before the value, e.g. `key: ` or `'key' => `. */
  prefix: string
  value: CodeNode
}

export interface PrintStyle {
  indent: number
  maxWidth: number
  trailingComma: boolean
}

function printInline(node: CodeNode): string {
  if (typeof node === 'string') return node
  if (node.items.length === 0) return node.open + node.close
  const inner = node.items.map((item) => item.prefix + printInline(item.value)).join(', ')
  return node.pad ? `${node.open} ${inner} ${node.close}` : `${node.open}${inner}${node.close}`
}

/**
 * Prints `node` on one line when it fits in `maxWidth` from `column`, else one item per line
 * (recursively). `level` is the indentation level of the line the node starts on.
 */
export function printNode(node: CodeNode, style: PrintStyle, level = 0, column = 0): string {
  const inline = printInline(node)
  if (typeof node === 'string' || node.items.length === 0) return inline
  if (column + inline.length <= style.maxWidth) return inline
  const inner = ' '.repeat(style.indent * (level + 1))
  const outer = ' '.repeat(style.indent * level)
  const lines = node.items.map(
    (item) =>
      inner +
      item.prefix +
      printNode(item.value, style, level + 1, inner.length + item.prefix.length)
  )
  const trailing = style.trailingComma ? ',' : ''
  return `${node.open}\n${lines.join(',\n')}${trailing}\n${outer}${node.close}`
}

/**
 * `head` + `value` + `tail` as one node: when `value` is a list, its brackets absorb `head`
 * and `tail`, so a wrapped pair keeps the key on the first line (`{Key: "a", Value: bson.D{`).
 */
export function wrapNode(head: string, value: CodeNode, tail: string): CodeNode {
  if (typeof value === 'string') return head + value + tail
  return { ...value, open: head + value.open, close: value.close + tail }
}

// ---------------------------------------------------------------------------------------------
// Values

const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

/** A JS number the Node.js driver stores as Int32 (else it stores a Double). */
export function isInt32Number(value: number): boolean {
  return (
    Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX && !Object.is(value, -0)
  )
}

/** A finite number as a float literal valid in Python and PHP: `1.0`, `1.5`, `1e+21`, `-0.0`. */
export function floatLiteral(value: number): string {
  if (Object.is(value, -0)) return '-0.0'
  const text = String(value)
  return /[.eE]/.test(text) ? text : `${text}.0`
}

/** True when the decimal integer string fits in a double without losing precision. */
export function isSafeIntegerString(value: string): boolean {
  try {
    const big = BigInt(value)
    return big <= MAX_SAFE && big >= -MAX_SAFE
  } catch {
    return false
  }
}

export interface BsonLike {
  _bsontype: string
  [key: string]: unknown
}

export function isBson(value: object): value is BsonLike {
  return typeof (value as { _bsontype?: unknown })._bsontype === 'string'
}

export function isDate(value: object): value is Date {
  return Object.prototype.toString.call(value) === '[object Date]'
}

export function isRegExp(value: object): value is RegExp {
  return Object.prototype.toString.call(value) === '[object RegExp]'
}

interface Stringable {
  toString(encoding?: string): string
}

export function bsonString(value: BsonLike, encoding?: string): string {
  return (value as unknown as Stringable).toString(encoding)
}

export interface BinaryInfo {
  subtype: number
  hex: string
  base64: string
  /** `xxxxxxxx-xxxx-…` when the value is a UUID (subtype 4, 16 bytes). */
  uuid: string | null
}

export function binaryInfo(value: BsonLike): BinaryInfo {
  const subtype = Number(value.sub_type ?? 0)
  const hex = bsonString(value, 'hex')
  const uuid =
    subtype === 4 && hex.length === 32
      ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
      : null
  return { subtype, hex, base64: bsonString(value, 'base64'), uuid }
}

export function objectIdHex(value: BsonLike): string {
  const withHex = value as unknown as { toHexString?: () => string }
  return withHex.toHexString ? withHex.toHexString() : bsonString(value)
}

/**
 * The BSON regex options the Node.js driver sends for a JavaScript RegExp (what Mongrove
 * actually runs): `i` → i, `m` → m, `g` → s; other flags are dropped. Sorted, as BSON wants.
 */
export function regExpBsonOptions(regex: RegExp): string {
  let options = ''
  if (regex.ignoreCase) options += 'i'
  if (regex.multiline) options += 'm'
  if (regex.global) options += 's'
  return options
}

/** The bytes of a hex string as `0x..` literals. */
export function hexByteLiterals(hex: string): string[] {
  return hex.match(/../g)?.map((pair) => `0x${pair}`) ?? []
}

/**
 * A C or C++ byte array declaration (`const uint8_t name[] = {…};`), 12 bytes per line when
 * it does not fit in `maxWidth` after `indent`.
 */
export function byteArray(
  type: string,
  name: string,
  bytes: string[],
  indent: string,
  maxWidth: number
): string {
  const head = `${type} ${name}[] = {`
  const inline = `${head}${bytes.join(', ')}};`
  if (indent.length + inline.length <= maxWidth) return inline
  const rows: string[] = []
  for (let index = 0; index < bytes.length; index += 12) {
    rows.push(`${indent}${indent}${bytes.slice(index, index + 12).join(', ')}`)
  }
  return `${head}\n${rows.join(',\n')}\n${indent}};`
}

/** The 16 bytes of a Decimal128 in BSON (little-endian) order, as `0x..` literals. */
export function decimal128ByteLiterals(value: BsonLike): string[] {
  const bytes = value.bytes as ArrayLike<number> | undefined
  return Array.from(bytes ?? [], (byte) => `0x${byte.toString(16).padStart(2, '0')}`)
}

/**
 * The string with lone UTF-16 surrogates replaced by U+FFFD, which is what a driver stores
 * (BSON strings are UTF-8). Languages with UTF-8 strings cannot write a lone surrogate.
 */
export function wellFormed(value: string): string {
  return value.replace(
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    '\ufffd'
  )
}

/** A string literal for C and C++: octal escapes for control characters, no trigraphs. */
export function cString(value: string): string {
  let body = ''
  let previous = ''
  for (const ch of wellFormed(value)) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\\' || ch === '"') body += `\\${ch}`
    else if (ch === '\n') body += '\\n'
    else if (ch === '\r') body += '\\r'
    else if (ch === '\t') body += '\\t'
    else if (code < 0x20 || code === 0x7f) body += `\\${code.toString(8).padStart(3, '0')}`
    else if (ch === '?' && previous === '?') body += '\\?'
    else body += ch
    previous = ch
  }
  return `"${body}"`
}

/** The parts of a date in UTC. */
export interface UtcParts {
  year: number
  /** 1–12. */
  month: number
  day: number
  hours: number
  minutes: number
  seconds: number
  milliseconds: number
}

export function utcParts(value: Date): UtcParts {
  return {
    year: value.getUTCFullYear(),
    month: value.getUTCMonth() + 1,
    day: value.getUTCDate(),
    hours: value.getUTCHours(),
    minutes: value.getUTCMinutes(),
    seconds: value.getUTCSeconds(),
    milliseconds: value.getUTCMilliseconds()
  }
}

/**
 * `head.call1().call2()` on one line when it fits in `maxWidth` from `column`, else one call
 * per line, each starting with `continuation`. `trailingDot` puts the dot at the end of the
 * previous line instead (Go).
 */
export function printChain(
  head: string,
  calls: string[],
  options: { column: number; maxWidth: number; continuation: string; trailingDot?: boolean }
): string {
  const inline = head + calls.map((call) => `.${call}`).join('')
  if (calls.length === 0 || options.column + inline.length <= options.maxWidth) return inline
  if (options.trailingDot) {
    return [head, ...calls]
      .map((part, index) => (index === 0 ? part : options.continuation + part))
      .join('.\n')
  }
  return [head, ...calls.map((call) => `${options.continuation}.${call}`)].join('\n')
}

/** True for a list-like key sequence "0", "1", … (a PHP array with these keys is a list). */
export function hasListKeys(keys: string[]): boolean {
  return keys.every((key, index) => key === String(index))
}

export const MAX_DEPTH = 200
