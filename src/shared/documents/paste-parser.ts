/**
 * Tolerant parser of pasted documents (features/paste-documents.md, *Paste: accepted input*).
 *
 * Shared by the renderer (live preview while the text is edited) and tests. It never executes
 * code: the text is first split into documents by a small scanner that understands strings,
 * comments and regular expressions, then each document is parsed
 * - as strict JSON / Extended JSON by a hand-written parser (fast path for large inputs), or
 * - as shell syntax through `parseShellField` (acorn + ejson-shell-parser in Strict mode).
 *
 * Accepted between documents: any mix of white space, new lines, commas, `[` / `]` (JSON
 * arrays) and comments. Every bare number is typed explicitly according to the *Numeric
 * types* option before evaluation, so integers beyond 2^53 keep every digit; Extended JSON
 * wrappers (`{"$numberLong": …}`, `{"$oid": …}`, …) and helper calls (`NumberLong(…)`,
 * `NumberInt(…)`, …) are always respected.
 */
import { parse as acornParse, type Expression, type Property } from 'acorn'
import { BSONRegExp, Double, EJSON, Int32, Long } from 'bson'
import { parseShellField } from '../query/parse-shell'
import { QUERY_ERROR_CODES } from '../query/error-codes'
import type { ParseErrorPosition } from '../types/query'
import type { PasteNumericMode } from '../types/paste'

/** Error codes of the parser (keys of the `paste` namespace). */
export const PASTE_ERROR_CODES = {
  /** A document is not closed before the next one starts. */
  unclosedBeforeNext: 'paste:errors.unclosedBeforeNext',
  /** A document is not closed at the end of the text. */
  unclosedAtEnd: 'paste:errors.unclosedAtEnd',
  /** Text that is not a document (`values.text`). */
  unexpected: 'paste:errors.unexpected',
  /** The same key twice in one object (`values.key`). */
  duplicateKey: 'paste:errors.duplicateKey',
  /** An integer that does not fit in Int32 (`values.value`). */
  int32Overflow: 'paste:errors.int32Overflow',
  /** An integer that does not fit in Int64 (`values.value`). */
  int64Overflow: 'paste:errors.int64Overflow',
  /** A malformed Extended JSON wrapper such as `{"$oid": 5}`. */
  invalidEjson: 'paste:errors.invalidEjson'
} as const

export interface PasteParseError {
  /** i18n key (namespaced). */
  code: string
  values?: Record<string, string>
  /** 1-based line and column in the whole pasted text. */
  position: ParseErrorPosition
}

/** One document found in the text, valid or not. */
export interface PasteEntry {
  /** Offsets of the document's text in the input (`end` exclusive). */
  start: number
  end: number
  /** 1-based line where the document starts. */
  line: number
  /** The document with BSON values, when valid. */
  document?: Record<string, unknown>
  error?: PasteParseError
}

export interface PasteParseOptions {
  numeric?: PasteNumericMode
}

// ----- positions ----------------------------------------------------------------------------

/** Offsets of line starts, for offset → line/column. */
class LineIndex {
  private readonly starts: number[] = [0]
  constructor(text: string) {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (c === 10) this.starts.push(i + 1)
      else if (c === 13) {
        if (text.charCodeAt(i + 1) === 10) i++
        this.starts.push(i + 1)
      }
    }
  }
  position(offset: number): ParseErrorPosition {
    let low = 0
    let high = this.starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if ((this.starts[mid] ?? 0) <= offset) low = mid
      else high = mid - 1
    }
    return { line: low + 1, column: offset - (this.starts[low] ?? 0) + 1 }
  }
}

// ----- splitting ----------------------------------------------------------------------------

interface Chunk {
  start: number
  end: number
  /** Splitting error: the chunk is not parsed. */
  error?: { code: string; offset: number; values?: Record<string, string> }
}

const isSpace = (c: string): boolean =>
  c === ' ' ||
  c === '\t' ||
  c === '\n' ||
  c === '\r' ||
  c === '\f' ||
  c === '\v' ||
  c === ' ' ||
  c === '﻿' ||
  c === ' ' ||
  c === ' '

/** Characters after which `/` starts a regular expression, not a division. */
const REGEX_BEFORE = new Set(['{', '[', '(', ',', ':'])

/** End offset (exclusive) of the comment starting at `i`, or -1 when `i` is not a comment. */
function commentEnd(text: string, i: number): number {
  if (text[i] !== '/') return -1
  if (text[i + 1] === '/') {
    let j = i + 2
    while (j < text.length && text[j] !== '\n' && text[j] !== '\r') j++
    return j
  }
  if (text[i + 1] === '*') {
    const close = text.indexOf('*/', i + 2)
    return close === -1 ? text.length : close + 2
  }
  return -1
}

/** End offset of the string starting at `i` (stops at a new line: acorn reports it). */
function stringEnd(text: string, i: number): number {
  const quote = text[i]
  let j = i + 1
  while (j < text.length) {
    const c = text[j]
    if (c === '\\') j += 2
    else if (c === quote) return j + 1
    else if (quote !== '`' && (c === '\n' || c === '\r')) return j
    else j++
  }
  return text.length
}

/** End offset of the regular expression literal starting at `i`, flags included. */
function regexEnd(text: string, i: number): number {
  let j = i + 1
  let inClass = false
  while (j < text.length) {
    const c = text[j]
    if (c === '\n' || c === '\r') return j
    if (c === '\\') j += 2
    else {
      if (c === '[') inClass = true
      else if (c === ']') inClass = false
      else if (c === '/' && !inClass) {
        j++
        while (j < text.length && /[a-z]/i.test(text[j] ?? '')) j++
        return j
      }
      j++
    }
  }
  return text.length
}

/**
 * Scans the document starting at `start` (a `{`). Returns its end, or an *unclosed* error when
 * the text ends, or when a `{` that can only start a new document appears (an object key
 * position: after `{` or `,` inside an object, or right after a value).
 */
function scanDocument(text: string, start: number): Chunk {
  const stack: string[] = ['{']
  let last = '{'
  let lastEnd = start + 1
  let i = start + 1
  while (i < text.length) {
    const c = text[i] as string
    if (isSpace(c)) {
      i++
      continue
    }
    const comment = commentEnd(text, i)
    if (comment !== -1) {
      i = comment
      continue
    }
    let next = i + 1
    let kind = c
    if (c === '"' || c === "'" || c === '`') {
      next = stringEnd(text, i)
      kind = 'v'
    } else if (c === '/' && REGEX_BEFORE.has(last)) {
      next = regexEnd(text, i)
      kind = 'v'
    } else if (c === '{') {
      if (stack[stack.length - 1] === '{' && last !== ':') {
        return {
          start,
          end: lastEnd,
          error: { code: PASTE_ERROR_CODES.unclosedBeforeNext, offset: lastEnd }
        }
      }
      stack.push(c)
    } else if (c === '[' || c === '(') {
      stack.push(c)
    } else if (c === '}' || c === ']' || c === ')') {
      stack.pop()
      if (stack.length === 0) return { start, end: i + 1 }
      kind = 'v'
    } else if (!/[\w$]/.test(c)) {
      kind = c
    } else {
      // identifier or number: consume it whole
      while (next < text.length && /[\w$.+-]/.test(text[next] ?? '')) {
        const d = text[next] as string
        // `+` / `-` only inside an exponent (`1e-5`)
        if ((d === '+' || d === '-') && !/[eE]/.test(text[next - 1] ?? '')) break
        next++
      }
      kind = 'v'
    }
    last = kind
    lastEnd = next
    i = next
  }
  return { start, end: lastEnd, error: { code: PASTE_ERROR_CODES.unclosedAtEnd, offset: lastEnd } }
}

/** Splits the text into document chunks and stray-text errors. */
function splitDocuments(text: string): Chunk[] {
  const chunks: Chunk[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i] as string
    if (isSpace(c) || c === ',' || c === '[' || c === ']' || c === ';') {
      i++
      continue
    }
    const comment = commentEnd(text, i)
    if (comment !== -1) {
      i = comment
      continue
    }
    if (c === '{') {
      const chunk = scanDocument(text, i)
      chunks.push(chunk)
      i = Math.max(chunk.end, i + 1)
      continue
    }
    // Stray text: up to the next `{` or the end of the line.
    let end = i
    while (end < text.length && text[end] !== '{' && text[end] !== '\n' && text[end] !== '\r') {
      end++
    }
    const stray = text.slice(i, end).trimEnd()
    chunks.push({
      start: i,
      end: i + stray.length,
      error: {
        code: PASTE_ERROR_CODES.unexpected,
        offset: i,
        values: { text: stray.length > 40 ? `${stray.slice(0, 40)}…` : stray }
      }
    })
    i = end
  }
  return chunks
}

// ----- numbers ------------------------------------------------------------------------------

const INT32_MIN = -(2n ** 31n)
const INT32_MAX = 2n ** 31n - 1n
const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
const INTEGER_TEXT = /^-?\d+$/

class ChunkError extends Error {
  constructor(
    readonly code: string,
    /** Offset in the chunk, or undefined (start of the chunk). */
    readonly offset?: number,
    readonly values?: Record<string, string>
  ) {
    super(code)
  }
}

type NumberChoice =
  | { type: 'int32'; text: string }
  | { type: 'int64'; text: string }
  | { type: 'double'; text: string }

/** BSON type of a plain number written as `raw` (sign included), per the numeric mode. */
function chooseNumber(raw: string, mode: PasteNumericMode, offset: number): NumberChoice {
  if (!INTEGER_TEXT.test(raw)) return { type: 'double', text: raw }
  const value = BigInt(raw)
  const text = value.toString()
  const fits32 = value >= INT32_MIN && value <= INT32_MAX
  const fits64 = value >= INT64_MIN && value <= INT64_MAX
  if (mode === 'int32') {
    if (!fits32) throw new ChunkError(PASTE_ERROR_CODES.int32Overflow, offset, { value: raw })
    return { type: 'int32', text }
  }
  if (mode === 'int64') {
    if (!fits64) throw new ChunkError(PASTE_ERROR_CODES.int64Overflow, offset, { value: raw })
    return { type: 'int64', text }
  }
  if (fits32) return { type: 'int32', text }
  if (fits64) return { type: 'int64', text }
  return { type: 'double', text: raw }
}

/** Keys of Extended JSON wrappers: their content is left to `EJSON.deserialize`. */
const EJSON_KEYS = new Set([
  '$oid',
  '$date',
  '$numberInt',
  '$numberLong',
  '$numberDouble',
  '$numberDecimal',
  '$binary',
  '$uuid',
  '$timestamp',
  '$regularExpression',
  '$regex',
  '$symbol',
  '$code',
  '$minKey',
  '$maxKey',
  '$undefined',
  '$dbPointer'
])

function isWrapperKeys(keys: readonly string[]): boolean {
  return keys.length > 0 && keys.length <= 2 && EJSON_KEYS.has(keys[0] ?? '')
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function deserializeWrapper(value: Record<string, unknown>, offset?: number): unknown {
  try {
    return EJSON.deserialize(value, { relaxed: false }) as unknown
  } catch {
    throw new ChunkError(PASTE_ERROR_CODES.invalidEjson, offset)
  }
}

// ----- JSON fast path -----------------------------------------------------------------------

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const NOT_JSON = Symbol('not JSON')
/** Thrown inside the JSON parser; one instance, so failing is cheap. */
const NOT_JSON_ERROR = new Error('not JSON')

/**
 * Strict JSON → BSON values. Returns NOT_JSON as soon as the text is not strict JSON (the
 * shell path then parses it and reports errors with positions).
 */
function parseJsonDocument(
  text: string,
  mode: PasteNumericMode
): Record<string, unknown> | typeof NOT_JSON {
  let i = 0
  const fail = (): never => {
    throw NOT_JSON_ERROR
  }
  const skip = (): void => {
    while (i < text.length && isSpace(text[i] as string)) i++
  }
  const parseString = (): string => {
    const end = stringEnd(text, i)
    if (text[i] !== '"' || text[end - 1] !== '"' || end - i < 2) fail()
    const slice = text.slice(i, end)
    i = end
    try {
      return JSON.parse(slice) as string
    } catch {
      return fail()
    }
  }
  // `raw`: inside an EJSON wrapper, numbers stay JS numbers for EJSON.deserialize.
  const parseValue = (raw: boolean): unknown => {
    skip()
    const c = text[i]
    if (c === '{') return parseObject(raw)
    if (c === '[') {
      i++
      const items: unknown[] = []
      skip()
      if (text[i] === ']') {
        i++
        return items
      }
      for (;;) {
        items.push(parseValue(raw))
        skip()
        if (text[i] === ',') i++
        else if (text[i] === ']') {
          i++
          return items
        } else fail()
      }
    }
    if (c === '"') return parseString()
    if (text.startsWith('true', i)) {
      i += 4
      return true
    }
    if (text.startsWith('false', i)) {
      i += 5
      return false
    }
    if (text.startsWith('null', i)) {
      i += 4
      return null
    }
    NUMBER.lastIndex = i
    const match = NUMBER.exec(text)
    if (!match) return fail()
    const start = i
    i += match[0].length
    if (raw) return Number(match[0])
    const choice = chooseNumber(match[0], mode, start)
    if (choice.type === 'int32') return new Int32(Number(choice.text))
    if (choice.type === 'int64') return Long.fromString(choice.text)
    return new Double(Number(choice.text))
  }
  const parseObject = (raw: boolean): unknown => {
    const start = i
    i++ // {
    const entries: [string, unknown][] = []
    const seen = new Set<string>()
    skip()
    if (text[i] === '}') {
      i++
      return {}
    }
    // Look ahead at the first key to know whether this is an Extended JSON wrapper.
    let wrapper = raw
    for (;;) {
      skip()
      const keyStart = i
      const key = parseString()
      if (entries.length === 0 && EJSON_KEYS.has(key)) wrapper = true
      if (seen.has(key)) throw new ChunkError(PASTE_ERROR_CODES.duplicateKey, keyStart, { key })
      seen.add(key)
      skip()
      if (text[i] !== ':') fail()
      i++
      entries.push([key, parseValue(wrapper)])
      skip()
      if (text[i] === ',') i++
      else if (text[i] === '}') {
        i++
        break
      } else fail()
    }
    const object: Record<string, unknown> = {}
    for (const [key, value] of entries) object[key] = value
    if (!raw && wrapper && isWrapperKeys(Object.keys(object))) {
      return deserializeWrapper(object, start)
    }
    if (!raw && '$ref' in object && '$id' in object) return deserializeWrapper(object, start)
    return object
  }

  try {
    skip()
    if (text[i] !== '{') return NOT_JSON
    const value = parseObject(false)
    skip()
    if (i !== text.length || !isPlainObject(value)) return NOT_JSON
    return value
  } catch (error) {
    if (error === NOT_JSON_ERROR) return NOT_JSON
    throw error
  }
}

// ----- shell path ---------------------------------------------------------------------------

const PREFIX = '(\n'
const SUFFIX = '\n)'
const ACORN_OPTIONS = { ecmaVersion: 6, sourceType: 'script', locations: true } as const

interface Rewrite {
  start: number
  end: number
  text: string
}

function propertyKey(property: Property): string | null {
  if (property.computed) return null
  const key = property.key
  if (key.type === 'Identifier') return key.name
  if (key.type === 'Literal') return String(key.value)
  return null
}

/** A numeric literal with an optional sign: `5`, `-1.5`, `+3`. */
function numericLiteral(node: Expression): { raw: string } | null {
  let sign = ''
  let inner: Expression = node
  if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
    sign = node.operator === '-' ? '-' : ''
    inner = node.argument
  }
  if (inner.type !== 'Literal' || typeof inner.value !== 'number') return null
  const raw = inner.raw ?? String(inner.value)
  // Hex, octal and binary literals: use their decimal value.
  const decimal = /^[0-9.eE+-]+$/.test(raw) ? raw : String(inner.value)
  return { raw: sign + decimal }
}

/** Rewrites bare numbers into explicit helpers; `NumberInt(…)` becomes `Int32(…)`. */
function collectShellRewrites(root: Expression, offset: number, mode: PasteNumericMode): Rewrite[] {
  const rewrites: Rewrite[] = []
  const visit = (node: Expression): void => {
    if (node.type === 'ObjectExpression') {
      const keys: string[] = []
      const seen = new Set<string>()
      for (const property of node.properties) {
        if (property.type !== 'Property') continue
        const key = propertyKey(property)
        if (key === null) continue
        if (seen.has(key)) {
          throw new ChunkError(PASTE_ERROR_CODES.duplicateKey, property.key.start - offset, {
            key
          })
        }
        seen.add(key)
        keys.push(key)
      }
      if (EJSON_KEYS.has(keys[0] ?? '')) return // wrapper content stays as written
      for (const property of node.properties) {
        if (property.type === 'Property') visit(property.value)
      }
      return
    }
    if (node.type === 'ArrayExpression') {
      for (const element of node.elements) {
        if (element && element.type !== 'SpreadElement') visit(element)
      }
      return
    }
    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      // Helper arguments are the helper's business (NumberLong(5), Timestamp(1, 2), …).
      if (node.callee.type === 'Identifier' && node.callee.name === 'NumberInt') {
        rewrites.push({ start: node.callee.start, end: node.callee.end, text: 'Int32' })
      }
      return
    }
    const literal = numericLiteral(node)
    if (!literal) return
    const choice = chooseNumber(literal.raw, mode, node.start - offset)
    let text: string
    if (choice.type === 'int32') text = `Int32(${choice.text})`
    else if (choice.type === 'int64') text = `NumberLong("${choice.text}")`
    else text = `Double(${choice.text})`
    rewrites.push({ start: node.start, end: node.end, text })
  }
  visit(root)
  return rewrites.map((r) => ({ ...r, start: r.start - offset, end: r.end - offset }))
}

function applyRewrites(text: string, rewrites: readonly Rewrite[]): string {
  let out = ''
  let cursor = 0
  for (const rewrite of [...rewrites].sort((a, b) => a.start - b.start)) {
    out += text.slice(cursor, rewrite.start) + rewrite.text
    cursor = rewrite.end
  }
  return out + text.slice(cursor)
}

const BSON_REGEX_OPTIONS = 'ilmsux'

/**
 * After evaluation: Extended JSON wrappers → BSON values, numbers left as JS numbers
 * (`NaN`, `Infinity`, results of `1 + 1`) typed, JS regular expressions → BSONRegExp.
 */
function normalize(value: unknown, mode: PasteNumericMode): unknown {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && !Object.is(value, -0) && Number.isSafeInteger(value)) {
      const choice = chooseNumber(String(value), mode, 0)
      if (choice.type === 'int32') return new Int32(value)
      if (choice.type === 'int64') return Long.fromString(choice.text)
    }
    return new Double(value)
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, mode))
  if (Object.prototype.toString.call(value) === '[object RegExp]') {
    const regex = value as RegExp
    const options = [...regex.flags].filter((flag) => BSON_REGEX_OPTIONS.includes(flag)).join('')
    return new BSONRegExp(regex.source, options)
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (isWrapperKeys(keys) || ('$ref' in value && '$id' in value)) {
      return deserializeWrapper(value)
    }
    return Object.fromEntries(keys.map((key) => [key, normalize(value[key], mode)]))
  }
  return value
}

function parseShellDocument(text: string, mode: PasteNumericMode): Record<string, unknown> {
  const wrapped = PREFIX + text + SUFFIX
  let rewrites: Rewrite[] | null = null
  try {
    const program = acornParse(wrapped, ACORN_OPTIONS)
    const statement = program.body[0]
    if (program.body.length === 1 && statement?.type === 'ExpressionStatement') {
      rewrites = collectShellRewrites(statement.expression, PREFIX.length, mode)
    }
  } catch (error) {
    if (error instanceof ChunkError) throw error
    // Syntax error: parseShellField below reports it with its position.
  }
  if (rewrites && rewrites.length > 0) {
    const parsed = parseShellField(applyRewrites(text, rewrites), 'filter')
    if (parsed.ok) return normalize(parsed.value, mode) as Record<string, unknown>
  }
  const parsed = parseShellField(text, 'filter')
  if (!parsed.ok) {
    const { code, position } = parsed.error
    throw new ChunkError(code, position ? offsetOf(text, position) : undefined)
  }
  if (rewrites && rewrites.length > 0) {
    // The rewritten text failed but the original did not: should not happen.
    throw new ChunkError(QUERY_ERROR_CODES.invalidValue)
  }
  return normalize(parsed.value, mode) as Record<string, unknown>
}

function offsetOf(text: string, position: ParseErrorPosition): number {
  let line = 1
  let i = 0
  while (line < position.line && i < text.length) {
    const c = text[i]
    if (c === '\n') line++
    else if (c === '\r') {
      if (text[i + 1] === '\n') i++
      line++
    }
    i++
  }
  return i + position.column - 1
}

// ----- public API ---------------------------------------------------------------------------

/** Parses one document's text (no splitting). Throws ChunkError. */
function parseChunk(text: string, mode: PasteNumericMode): Record<string, unknown> {
  const json = parseJsonDocument(text, mode)
  if (json !== NOT_JSON) return json
  const document = parseShellDocument(text, mode)
  if (!isPlainObject(document)) throw new ChunkError(QUERY_ERROR_CODES.notAnObject)
  return document
}

/**
 * Finds every document in the pasted text. Valid documents carry their BSON value; the
 * others an error with line and column in the whole text. Never executes code.
 */
export function parsePastedText(text: string, options: PasteParseOptions = {}): PasteEntry[] {
  const mode = options.numeric ?? 'keep'
  const lines = new LineIndex(text)
  return splitDocuments(text).map((chunk) => {
    const line = lines.position(chunk.start).line
    const base = { start: chunk.start, end: chunk.end, line }
    if (chunk.error) {
      const { code, offset, values } = chunk.error
      return {
        ...base,
        error: { code, position: lines.position(offset), ...(values ? { values } : {}) }
      }
    }
    try {
      return { ...base, document: parseChunk(text.slice(chunk.start, chunk.end), mode) }
    } catch (error) {
      if (error instanceof ChunkError) {
        return {
          ...base,
          error: {
            code: error.code,
            position: lines.position(chunk.start + (error.offset ?? 0)),
            ...(error.values ? { values: error.values } : {})
          }
        }
      }
      return {
        ...base,
        error: { code: QUERY_ERROR_CODES.invalidValue, position: lines.position(chunk.start) }
      }
    }
  })
}

/** Offsets of the documents found in the text (same splitting as `parsePastedText`). */
export function pastedRanges(text: string): { start: number; end: number }[] {
  return splitDocuments(text).map(({ start, end }) => ({ start, end }))
}
