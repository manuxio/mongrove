/**
 * The editor's *JSON* tab: a document as editable shell-syntax text and back.
 *
 * Parsing goes through `parseShellField` (ejson-shell-parser in Strict mode: values and BSON
 * helpers only, never code execution). The shell parser turns every bare number into a JS
 * number, which would lose the BSON type, so before evaluating, each bare numeric literal of
 * the document (`5`, `-1.5`, `9007199254740993`) is rewritten into an explicit helper call
 * (`Int32(5)`, `Double(-1.5)`, `NumberLong("9007199254740993")`) chosen from the field's type
 * in `previous` and the literal's own text, so that integers beyond 2^53 keep every digit.
 * Numbers produced in other ways (`NaN`, `Infinity`, `NumberInt(5)`, `1 + 1`) are typed
 * afterwards with the same rules.
 */
import { parse as acornParse, type Expression, type Node, type Property } from 'acorn'
import { BSONRegExp, Decimal128, Double, Int32, Long } from 'bson'
import { formatShellValue } from '../query/shell-format'
import { parseShellField } from '../query/parse-shell'
import { QUERY_ERROR_CODES } from '../query/error-codes'
import type { ParseErrorPosition } from '../types/query'
import { getAtPath } from './paths'
import { editableTypeOf, isPlainDocument, type EditableType } from './typed-values'

/** Error codes of the JSON tab (keys of the `documentEditor` namespace). */
export const JSON_TEXT_ERROR_CODES = {
  /** The same key twice in one object (`values.key`). */
  duplicateKey: 'documentEditor:json.duplicateKey'
} as const

/** Indented shell syntax (`ObjectId("…")`, `ISODate("…")`, `NumberLong(…)`, …). */
export function documentToText(document: unknown): string {
  return formatShellValue(document, 2)
}

export type DocumentTextResult =
  | { ok: true; document: Record<string, unknown> }
  | { ok: false; code: string; position?: ParseErrorPosition; values?: Record<string, string> }

/** Same wrapping as `parseShellField`, so positions map the same way. */
const PREFIX = '(\n'
const SUFFIX = '\n)'
const ACORN_OPTIONS = { ecmaVersion: 6, sourceType: 'script', locations: true } as const

const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
const DECIMAL_DIGITS = /^\d+$/
const DECIMAL_TEXT = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

type NumberType = 'int32' | 'int64' | 'double' | 'decimal128'

interface Rewrite {
  start: number
  end: number
  text: string
}

class TextError extends Error {
  constructor(
    readonly code: string,
    readonly position?: ParseErrorPosition,
    readonly values?: Record<string, string>
  ) {
    super(code)
  }
}

/**
 * Parses the text into a document with BSON values. Plain numbers keep the type of the
 * field at the same path in `previous` when it was numeric; otherwise integers become Int32
 * when they fit, else Int64, and decimals Double. Never executes code.
 */
export function textToDocument(text: string, previous?: unknown): DocumentTextResult {
  const first = parseShellField(text, 'filter')
  if (!first.ok) {
    const { code, position } = first.error
    return position ? { ok: false, code, position } : { ok: false, code }
  }
  if (text.trim() === '') return { ok: true, document: {} }
  let rewrites: Rewrite[]
  try {
    rewrites = collectRewrites(text, previous)
  } catch (error) {
    if (error instanceof TextError) {
      return {
        ok: false,
        code: error.code,
        ...(error.position ? { position: error.position } : {}),
        ...(error.values ? { values: error.values } : {})
      }
    }
    return { ok: false, code: QUERY_ERROR_CODES.invalidValue }
  }
  const parsed =
    rewrites.length === 0 ? first : parseShellField(applyRewrites(text, rewrites), 'filter')
  if (!parsed.ok) return { ok: false, code: parsed.error.code }
  return { ok: true, document: normalize(parsed.value, [], previous) as Record<string, unknown> }
}

// ----- numeric types ------------------------------------------------------------------------

function previousNumberType(previous: unknown, path: readonly string[]): NumberType | null {
  if (previous === undefined) return null
  const type: EditableType | null = editableTypeOf(getAtPath(previous, path))
  return type === 'int32' || type === 'int64' || type === 'double' || type === 'decimal128'
    ? type
    : null
}

/**
 * The BSON type of a bare number. `digits` is the literal's text when it is a plain decimal
 * integer (no point, no exponent), used to check the Int64 range exactly.
 */
function numberTypeFor(
  value: number,
  previousType: NumberType | null,
  digits: bigint | null,
  hasPoint: boolean
): NumberType {
  const integral =
    digits !== null || (Number.isInteger(value) && !Object.is(value, -0) && !hasPoint)
  const big = digits ?? (integral ? BigInt(value) : null)
  const fitsInt32 = big !== null && big >= BigInt(INT32_MIN) && big <= BigInt(INT32_MAX)
  const fitsInt64 = big !== null && big >= INT64_MIN && big <= INT64_MAX
  switch (previousType) {
    case 'double':
    case 'decimal128':
      return previousType
    case 'int64':
      if (fitsInt64) return 'int64'
      break
    case 'int32':
      if (fitsInt32) return 'int32'
      break
    default:
      break
  }
  if (fitsInt32) return 'int32'
  if (fitsInt64) return 'int64'
  return 'double'
}

// ----- literal rewriting --------------------------------------------------------------------

function mapPosition(node: Node, text: string): ParseErrorPosition | undefined {
  const loc = node.loc?.start
  if (!loc) return undefined
  const lines = text.split(/\r\n|\r|\n|\u2028|\u2029/)
  const line = Math.min(Math.max(loc.line - 1, 1), lines.length)
  return { line, column: loc.line - 1 < 1 ? 1 : loc.column + 1 }
}

function propertyKey(property: Property): string | null {
  if (property.computed) return null
  const key = property.key
  if (key.type === 'Identifier') return key.name
  if (key.type === 'Literal') return String(key.value)
  return null
}

/** A numeric literal, possibly with a sign: `5`, `-1.5`, `+3`. */
function numericLiteral(
  node: Expression
): { raw: string; value: number; negative: boolean } | null {
  let negative = false
  let inner: Expression = node
  if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
    negative = node.operator === '-'
    inner = node.argument
  }
  if (inner.type !== 'Literal' || typeof inner.value !== 'number') return null
  const raw = inner.raw ?? String(inner.value)
  return { raw, value: negative ? -inner.value : inner.value, negative }
}

function literalRewrite(
  node: Expression,
  path: readonly string[],
  previous: unknown
): Rewrite | null {
  const literal = numericLiteral(node)
  if (!literal) return null
  const { raw, value, negative } = literal
  const sign = negative ? '-' : ''
  const digits = DECIMAL_DIGITS.test(raw) ? BigInt(sign + raw) : null
  const hasPoint = /[.]/.test(raw) || (/[eE]-/.test(raw) && !Number.isInteger(value))
  const type = numberTypeFor(value, previousNumberType(previous, path), digits, hasPoint)
  const decimalText = DECIMAL_TEXT.test(raw) ? sign + raw : String(value)
  let text: string
  switch (type) {
    case 'int32':
      text = `Int32(${String(digits ?? value)})`
      break
    case 'int64':
      text = `NumberLong("${String(digits ?? BigInt(value))}")`
      break
    case 'decimal128':
      text = `NumberDecimal("${decimalText}")`
      break
    case 'double':
      text = `Double(${sign}${raw})`
      break
  }
  return { start: node.start, end: node.end, text }
}

function collectRewrites(text: string, previous: unknown): Rewrite[] {
  const wrapped = PREFIX + text + SUFFIX
  const program = acornParse(wrapped, ACORN_OPTIONS)
  const statement = program.body[0]
  if (statement?.type !== 'ExpressionStatement') return []
  const rewrites: Rewrite[] = []
  const visit = (node: Expression, path: readonly string[]): void => {
    if (node.type === 'ObjectExpression') {
      const seen = new Set<string>()
      for (const property of node.properties) {
        if (property.type !== 'Property') continue
        const key = propertyKey(property)
        if (key === null) continue
        if (seen.has(key)) {
          throw new TextError(JSON_TEXT_ERROR_CODES.duplicateKey, mapPosition(property.key, text), {
            key
          })
        }
        seen.add(key)
        visit(property.value, [...path, key])
      }
      return
    }
    if (node.type === 'ArrayExpression') {
      node.elements.forEach((element, index) => {
        if (element && element.type !== 'SpreadElement') visit(element, [...path, String(index)])
      })
      return
    }
    const rewrite = literalRewrite(node, path, previous)
    if (rewrite) rewrites.push(rewrite)
  }
  visit(statement.expression, [])
  // Offsets in the wrapped text → offsets in `text`.
  return rewrites.map((r) => ({ ...r, start: r.start - PREFIX.length, end: r.end - PREFIX.length }))
}

function applyRewrites(text: string, rewrites: Rewrite[]): string {
  let out = ''
  let cursor = 0
  for (const rewrite of [...rewrites].sort((a, b) => a.start - b.start)) {
    out += text.slice(cursor, rewrite.start) + rewrite.text
    cursor = rewrite.end
  }
  return out + text.slice(cursor)
}

// ----- normalisation ------------------------------------------------------------------------

const BSON_REGEX_OPTIONS = 'ilmsux'

/** Types the numbers left as JS numbers and turns JS regular expressions into BSONRegExp. */
function normalize(value: unknown, path: readonly string[], previous: unknown): unknown {
  if (typeof value === 'number') {
    const type = numberTypeFor(value, previousNumberType(previous, path), null, false)
    switch (type) {
      case 'int32':
        return new Int32(value)
      case 'int64':
        return Long.fromBigInt(BigInt(value))
      case 'decimal128':
        return Decimal128.fromString(String(value))
      case 'double':
        return new Double(value)
    }
  }
  if (Array.isArray(value))
    return value.map((item, i) => normalize(item, [...path, String(i)], previous))
  if (Object.prototype.toString.call(value) === '[object RegExp]') {
    const regex = value as RegExp
    const options = [...regex.flags].filter((flag) => BSON_REGEX_OPTIONS.includes(flag)).join('')
    return new BSONRegExp(regex.source, options)
  }
  if (isPlainDocument(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalize(item, [...path, key], previous)])
    )
  }
  return value
}
