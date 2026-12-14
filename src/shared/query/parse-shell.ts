/**
 * Parser for the Query / Projection / Sort fields (§4), shared by the renderer (live
 * validation) and main (execution: main always parses the raw text again).
 *
 * Evaluation is done by `ejson-shell-parser`, which never executes code: it walks an AST
 * and only calls a fixed list of BSON helpers. We run it in **Strict mode** plus comments:
 * - Strict accepts everything §4 needs (ObjectId, ISODate, NumberLong, NumberInt,
 *   NumberDecimal, new Date, UUID, BinData, Timestamp, MinKey/MaxKey, /regex/i, unquoted keys,
 *   single quotes, trailing commas in objects/arrays, function values for `$where`/`$function`,
 *   which are kept as source strings and never run here).
 * - Extended/Loose additionally allow method calls (`Date.now()`, and any prototype method on
 *   a literal such as `"a".repeat(1e9)`), which is a denial-of-service vector in the
 *   renderer and is not needed for queries. Comments are harmless, so they are enabled.
 *
 * Before evaluating, the text is parsed with acorn (the same ES6 grammar the library uses) so
 * that errors come with a line/column, and the AST is checked with the same rules as the
 * library's Strict checker, slightly stricter (no getters/setters, no sparse arrays, no
 * `typeof`/`void`/`delete`), to report the position of the first unsupported node.
 *
 * `UUID("…")` and `BinData(t, "…")` with literal arguments are rewritten to
 * `Binary([bytes], subtype)` before evaluation: the library implements them with Node's
 * `Buffer`, which does not exist in the sandboxed renderer. This also validates their input
 * (the library would silently accept bad hex).
 */
import { parse as acornParse, type Expression, type Node, type Program } from 'acorn'
import * as shellParserModule from 'ejson-shell-parser'
import type { ParseErrorPosition, ShellParseResult } from '../types/query'
import { QUERY_ERROR_CODES } from './error-codes'

export type ShellFieldKind = 'filter' | 'projection' | 'sort'

type ParseFn = (input: string, options?: Record<string, unknown>) => unknown

/**
 * The library ships CommonJS (`exports.default = parse`) and an ES module. Bundlers pick the
 * ES module, where `default` is the function; Node's ESM loader exposes `module.exports` as
 * `default`, so the function is one level deeper.
 */
function resolveParse(): ParseFn {
  const outer = (shellParserModule as { default?: unknown }).default
  if (typeof outer === 'function') return outer as ParseFn
  const inner = (outer as { default?: unknown } | undefined)?.default
  if (typeof inner === 'function') return inner as ParseFn
  throw new Error('ejson-shell-parser: parse function not found')
}

const evaluate = resolveParse()
const EVAL_OPTIONS = { mode: 'strict', allowMethods: false, allowComments: true }

/** Same grammar as the library (it parses with ecmaVersion 6). */
const ACORN_OPTIONS = { ecmaVersion: 6, sourceType: 'script', locations: true } as const

/** Text is wrapped like the library does, so a trailing `// comment` cannot eat the paren. */
const PREFIX = '(\n'
const SUFFIX = '\n)'

/** Functions callable with or without `new` (the library's scope). */
const HELPERS = new Set([
  'RegExp',
  'Binary',
  'BinData',
  'UUID',
  'Code',
  'DBRef',
  'Decimal128',
  'NumberDecimal',
  'Double',
  'Int32',
  'NumberInt',
  'Long',
  'NumberLong',
  'Int64',
  'Map',
  'MaxKey',
  'MinKey',
  'ObjectID',
  'ObjectId',
  'Symbol',
  'Timestamp',
  'ISODate',
  'Date'
])

const SAFE_IDENTIFIERS = new Set(['Infinity', 'NaN', 'undefined'])
const SAFE_UNARY = new Set(['-', '+', '!', '~'])

interface Rewrite {
  start: number
  end: number
  text: string
}

class FieldError extends Error {
  constructor(
    readonly code: string,
    readonly position?: ParseErrorPosition
  ) {
    super(code)
  }
}

/**
 * Parses one shell-syntax field. Empty or whitespace-only text means `{}`.
 * The result value is always a plain object on success; it may contain BSON values built by
 * the library (check them with `_bsontype`, not `instanceof`: in Node the library may load a
 * different copy of `bson`).
 *
 * `_kind` is reserved for field-specific checks; the three fields share the same grammar.
 */
export function parseShellField(text: string, _kind: ShellFieldKind): ShellParseResult {
  if (text.trim() === '') return { ok: true, value: {} }
  try {
    return { ok: true, value: parseObject(text) }
  } catch (error) {
    if (error instanceof FieldError) {
      return {
        ok: false,
        error:
          error.position === undefined
            ? { code: error.code }
            : { code: error.code, position: error.position }
      }
    }
    return { ok: false, error: { code: QUERY_ERROR_CODES.invalidValue } }
  }
}

function parseObject(text: string): Record<string, unknown> {
  const wrapped = PREFIX + text + SUFFIX
  const program = parseAst(wrapped, text)
  const statement = program.body[0]
  if (program.body.length !== 1 || statement?.type !== 'ExpressionStatement') {
    const extra = program.body[1] ?? program
    throw new FieldError(QUERY_ERROR_CODES.unsupportedExpression, positionOf(extra, text))
  }
  const root = statement.expression
  const offending = findUnsupported(root)
  if (offending) {
    throw new FieldError(QUERY_ERROR_CODES.unsupportedExpression, positionOf(offending, text))
  }
  if (root.type !== 'ObjectExpression') {
    throw new FieldError(QUERY_ERROR_CODES.notAnObject, positionOf(root, text))
  }

  const rewrites: Rewrite[] = []
  collectRewrites(root, rewrites, text)
  const source = applyRewrites(wrapped, rewrites, PREFIX.length, wrapped.length - SUFFIX.length)

  let value: unknown
  try {
    value = evaluate(source, EVAL_OPTIONS)
  } catch {
    throw locateInvalidValue(root, wrapped, rewrites, text)
  }
  if (!isPlainObject(value)) {
    // The library rejected something our checker accepted (it returns "" in that case).
    throw new FieldError(QUERY_ERROR_CODES.unsupportedExpression)
  }
  if (containsInvalidDate(value)) throw locateInvalidValue(root, wrapped, rewrites, text)
  return value
}

function parseAst(wrapped: string, text: string): Program {
  try {
    return acornParse(wrapped, ACORN_OPTIONS)
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc
    throw new FieldError(QUERY_ERROR_CODES.syntax, loc ? mapPosition(loc, text) : undefined)
  }
}

/** Maps an acorn location in the wrapped text (1-based line, 0-based column) to the input. */
function mapPosition(loc: { line: number; column: number }, text: string): ParseErrorPosition {
  const lines = text.split(/\r\n|\r|\n|\u2028|\u2029/)
  const line = loc.line - 1
  if (line < 1) return { line: 1, column: 1 }
  if (line > lines.length) {
    return { line: lines.length, column: (lines[lines.length - 1] ?? '').length + 1 }
  }
  return { line, column: loc.column + 1 }
}

function positionOf(node: Node, text: string): ParseErrorPosition | undefined {
  return node.loc ? mapPosition(node.loc.start, text) : undefined
}

/** Returns the first node the evaluator does not support, or null. */
function findUnsupported(node: Expression): Node | null {
  switch (node.type) {
    case 'Identifier':
      return SAFE_IDENTIFIERS.has(node.name) ? null : node
    case 'Literal':
      return null
    case 'ArrayExpression':
      for (const element of node.elements) {
        if (element === null) return node
        if (element.type === 'SpreadElement') return element
        const bad = findUnsupported(element)
        if (bad) return bad
      }
      return null
    case 'UnaryExpression':
      return SAFE_UNARY.has(node.operator) ? findUnsupported(node.argument) : node
    case 'BinaryExpression':
      if (node.left.type === 'PrivateIdentifier') return node.left
      return findUnsupported(node.left) ?? findUnsupported(node.right)
    case 'CallExpression':
    case 'NewExpression':
      if (node.callee.type !== 'Identifier' || !HELPERS.has(node.callee.name)) return node
      for (const arg of node.arguments) {
        if (arg.type === 'SpreadElement') return arg
        const bad = findUnsupported(arg)
        if (bad) return bad
      }
      return null
    case 'ObjectExpression':
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') return property
        if (property.computed || property.method || property.kind !== 'init') return property
        if (property.key.type !== 'Identifier' && property.key.type !== 'Literal') {
          return property.key
        }
        const value = property.value
        // Function values ($where, $function, $accumulator) are kept as source text.
        if (value.type === 'FunctionExpression' || value.type === 'ArrowFunctionExpression') {
          continue
        }
        const bad = findUnsupported(value)
        if (bad) return bad
      }
      return null
    default:
      return node
  }
}

/** Walks the (already checked) tree, skipping function values, in post-order. */
function forEachHelperCall(
  node: Expression,
  visit: (call: Expression & { callee: { type: 'Identifier'; name: string } }) => void
): void {
  switch (node.type) {
    case 'ArrayExpression':
      for (const element of node.elements) {
        if (element && element.type !== 'SpreadElement') forEachHelperCall(element, visit)
      }
      return
    case 'UnaryExpression':
      forEachHelperCall(node.argument, visit)
      return
    case 'BinaryExpression':
      if (node.left.type !== 'PrivateIdentifier') forEachHelperCall(node.left, visit)
      forEachHelperCall(node.right, visit)
      return
    case 'CallExpression':
    case 'NewExpression':
      for (const arg of node.arguments) {
        if (arg.type !== 'SpreadElement') forEachHelperCall(arg, visit)
      }
      if (node.callee.type === 'Identifier') {
        visit(node as Expression & { callee: { type: 'Identifier'; name: string } })
      }
      return
    case 'ObjectExpression':
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') continue
        const value = property.value
        if (value.type !== 'FunctionExpression' && value.type !== 'ArrowFunctionExpression') {
          forEachHelperCall(value, visit)
        }
      }
      return
    default:
      return
  }
}

function collectRewrites(root: Expression, out: Rewrite[], text: string): void {
  forEachHelperCall(root, (call) => {
    if (call.type !== 'CallExpression' && call.type !== 'NewExpression') return
    const name = call.callee.name
    const args = call.arguments
    if (name === 'UUID' && args.length === 1 && isStringLiteral(args[0])) {
      const bytes = hexToBytes(args[0].value.replace(/-/g, ''))
      if (!bytes || bytes.length !== 16) {
        throw new FieldError(QUERY_ERROR_CODES.invalidValue, positionOf(call, text))
      }
      out.push({ start: call.start, end: call.end, text: binaryCall(bytes, 4) })
    } else if (name === 'BinData' && args.length === 2 && isStringLiteral(args[1])) {
      const subtype = args[0]
      const bytes = base64ToBytes(args[1].value)
      if (
        subtype?.type !== 'Literal' ||
        typeof subtype.value !== 'number' ||
        !Number.isInteger(subtype.value) ||
        subtype.value < 0 ||
        subtype.value > 255 ||
        !bytes
      ) {
        throw new FieldError(QUERY_ERROR_CODES.invalidValue, positionOf(call, text))
      }
      out.push({ start: call.start, end: call.end, text: binaryCall(bytes, subtype.value) })
    }
  })
}

function isStringLiteral(node: Node | undefined): node is Node & { value: string } {
  return node?.type === 'Literal' && typeof (node as { value?: unknown }).value === 'string'
}

function binaryCall(bytes: Uint8Array, subtype: number): string {
  return `Binary([${Array.from(bytes).join(',')}], ${subtype})`
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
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

/** Returns `source[start, end)` with the rewrites that fall inside that range applied. */
function applyRewrites(source: string, rewrites: Rewrite[], start: number, end: number): string {
  const inside = rewrites
    .filter((r) => r.start >= start && r.end <= end)
    .sort((a, b) => a.start - b.start)
  let out = ''
  let cursor = start
  for (const rewrite of inside) {
    out += source.slice(cursor, rewrite.start) + rewrite.text
    cursor = rewrite.end
  }
  return out + source.slice(cursor, end)
}

/**
 * The evaluation failed (a helper threw) or produced an invalid date: evaluate each helper
 * call on its own, innermost first, to find the culprit.
 */
function locateInvalidValue(
  root: Expression,
  wrapped: string,
  rewrites: Rewrite[],
  text: string
): FieldError {
  let culprit: Node | null = null
  forEachHelperCall(root, (call) => {
    if (culprit) return
    try {
      const value = evaluate(applyRewrites(wrapped, rewrites, call.start, call.end), EVAL_OPTIONS)
      if (isInvalidDate(value)) culprit = call
    } catch {
      culprit = call
    }
  })
  return new FieldError(
    QUERY_ERROR_CODES.invalidValue,
    culprit ? positionOf(culprit, text) : undefined
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function isInvalidDate(value: unknown): boolean {
  return (
    Object.prototype.toString.call(value) === '[object Date]' &&
    Number.isNaN((value as Date).getTime())
  )
}

function containsInvalidDate(value: unknown, depth = 0): boolean {
  if (isInvalidDate(value)) return true
  if (depth > 200 || typeof value !== 'object' || value === null) return false
  if (Array.isArray(value)) return value.some((item) => containsInvalidDate(item, depth + 1))
  if (!isPlainObject(value)) return false
  return Object.values(value).some((item) => containsInvalidDate(item, depth + 1))
}
