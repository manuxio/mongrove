/**
 * Parsing and printing of aggregation pipelines (`features/aggregation-editor.md`), shared by
 * the renderer (live validation, copy / paste, Query Code) and main (execution: main always
 * parses the stage texts again).
 *
 * Stage bodies are parsed with the same safe shell parser as the query fields
 * (`parseShellField`, never `eval`): a body is any shell value (`{ … }`, `20`, `"total"`,
 * `["a", "b"]`), so it is wrapped in a one-key document before parsing and unwrapped after.
 */
import { EJSON } from 'bson'
import { parseShellField } from '../query/parse-shell'
import { formatShellKey, formatShellValue } from '../query/shell-format'
import type { ParseErrorPosition, ShellParseResult } from '../types/query'
import type { PipelineStageText } from '../types/aggregation'
import { AGGREGATION_ERROR_CODES } from './error-codes'
import {
  isValidOperatorName,
  isWriteOperator,
  stageOperator,
  type StageBodyShape
} from './operators'

const WRAP_KEY = '__mongroveStageBody'
const WRAP_PREFIX = `{ ${WRAP_KEY}:\n`
const WRAP_SUFFIX = '\n}'

type Failure = Extract<ShellParseResult, { ok: false }>

function failure(code: string, position?: ParseErrorPosition): Failure {
  return { ok: false, error: position ? { code, position } : { code } }
}

function lineCount(text: string): string[] {
  return text.split(/\r\n|\r|\n|\u2028|\u2029/)
}

/** Maps a position in the wrapped text to the body (the wrapper adds one line before it). */
function unwrapPosition(
  position: ParseErrorPosition | undefined,
  text: string
): ParseErrorPosition | undefined {
  if (!position) return undefined
  const lines = lineCount(text)
  const line = position.line - 1
  if (line < 1) return { line: 1, column: 1 }
  if (line > lines.length) {
    return { line: lines.length, column: (lines[lines.length - 1] ?? '').length + 1 }
  }
  return { line, column: position.column }
}

/**
 * Parses any shell-syntax value (document, array, string, number, BSON helper…). Empty text
 * is an error (`emptyStage`). Error positions refer to `text`.
 */
export function parseShellValue(text: string): ShellParseResult {
  if (text.trim() === '') return failure(AGGREGATION_ERROR_CODES.emptyStage)
  const result = parseShellField(WRAP_PREFIX + text + WRAP_SUFFIX, 'filter')
  if (!result.ok) return failure(result.error.code, unwrapPosition(result.error.position, text))
  const wrapped = result.value as Record<string, unknown>
  const keys = Object.keys(wrapped)
  // `1, other: 2` would add a second key to the wrapper.
  if (keys.length !== 1 || keys[0] !== WRAP_KEY) return failure(AGGREGATION_ERROR_CODES.extraValue)
  return { ok: true, value: wrapped[WRAP_KEY] }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if (typeof (value as { _bsontype?: unknown })._bsontype === 'string') return false
  const tag = Object.prototype.toString.call(value)
  return tag === '[object Object]'
}

function isNumeric(value: unknown): boolean {
  if (typeof value === 'number') return true
  const type = (value as { _bsontype?: unknown } | null)?._bsontype
  return type === 'Int32' || type === 'Long' || type === 'Double' || type === 'Decimal128'
}

const SHAPE_ERRORS: Record<Exclude<StageBodyShape, 'any'>, string> = {
  object: AGGREGATION_ERROR_CODES.expectedObject,
  number: AGGREGATION_ERROR_CODES.expectedNumber,
  string: AGGREGATION_ERROR_CODES.expectedString,
  stringOrObject: AGGREGATION_ERROR_CODES.expectedStringOrObject,
  stringOrArray: AGGREGATION_ERROR_CODES.expectedStringOrArray
}

function matchesShape(value: unknown, shape: StageBodyShape): boolean {
  switch (shape) {
    case 'object':
      return isPlainObject(value)
    case 'number':
      return isNumeric(value)
    case 'string':
      return typeof value === 'string'
    case 'stringOrObject':
      return typeof value === 'string' || isPlainObject(value)
    case 'stringOrArray':
      return (
        typeof value === 'string' ||
        (Array.isArray(value) && value.every((item) => typeof item === 'string'))
      )
    case 'any':
      return true
  }
}

/**
 * Parses one stage into the document sent to the server, `{ [operator]: body }`. Checks the
 * operator name and, for known operators, the shape of the body (document, number, …).
 */
export function parseStage(stage: PipelineStageText): ShellParseResult {
  if (!isValidOperatorName(stage.operator)) return failure(AGGREGATION_ERROR_CODES.invalidOperator)
  const body = parseShellValue(stage.body)
  if (!body.ok) return body
  const shape = stageOperator(stage.operator)?.shape ?? 'any'
  if (shape !== 'any' && !matchesShape(body.value, shape)) return failure(SHAPE_ERRORS[shape])
  return { ok: true, value: { [stage.operator]: body.value } }
}

export type PipelineParseResult =
  | { ok: true; pipeline: Record<string, unknown>[] }
  | { ok: false; index: number; error: Failure['error'] }

/**
 * Parses the stages to run, in order. `$out` / `$merge` must be the last stage. Stops at the
 * first invalid stage (`index` is its position in `stages`).
 */
export function parsePipeline(stages: readonly PipelineStageText[]): PipelineParseResult {
  const pipeline: Record<string, unknown>[] = []
  for (const [index, stage] of stages.entries()) {
    const result = parseStage(stage)
    if (!result.ok) return { ok: false, index, error: result.error }
    if (isWriteOperator(stage.operator) && index !== stages.length - 1) {
      return { ok: false, index, error: { code: AGGREGATION_ERROR_CODES.writeNotLast } }
    }
    pipeline.push(result.value as Record<string, unknown>)
  }
  return { ok: true, pipeline }
}

/** True when the stages contain `$out` or `$merge`. */
export function hasWriteStage(stages: readonly PipelineStageText[]): boolean {
  return stages.some((stage) => isWriteOperator(stage.operator))
}

export interface WriteTarget {
  database: string
  collection: string
}

/**
 * The collection written by a parsed `$out` / `$merge` stage (`"coll"`, `{ db, coll }`,
 * `{ into: "coll" }`, `{ into: { db, coll } }`); `database` is the pipeline's database.
 * Null when the stage is not a write stage or names no collection.
 */
export function writeTargetOf(stage: unknown, database: string): WriteTarget | null {
  if (!isPlainObject(stage)) return null
  const [operator] = Object.keys(stage)
  if (operator === undefined || !isWriteOperator(operator)) return null
  let target: unknown = stage[operator]
  if (operator === '$merge' && isPlainObject(target)) target = target.into
  if (typeof target === 'string') return target ? { database, collection: target } : null
  if (!isPlainObject(target) || typeof target.coll !== 'string' || target.coll === '') return null
  return {
    database: typeof target.db === 'string' && target.db !== '' ? target.db : database,
    collection: target.coll
  }
}

// ---------------------------------------------------------------------------------------------
// Printing (Copy pipeline, Query Code, saved pipelines)

/** A stage as shell code: `{ $match: { … } }`; a body that does not parse is kept as typed. */
function stageShell(stage: PipelineStageText, indent: number, level: number): string {
  const key = formatShellKey(stage.operator)
  const parsed = parseShellValue(stage.body)
  const pad = ' '.repeat(indent * (level + 1))
  if (parsed.ok) {
    const body = formatShellValue(parsed.value, indent)
    if (indent === 0) return `{ ${key}: ${body} }`
    const reindented = body.split('\n').join(`\n${pad}`)
    return `{\n${pad}${key}: ${reindented}\n${' '.repeat(indent * level)}}`
  }
  const raw = stage.body.trim()
  if (indent === 0) return `{ ${key}: ${raw.replace(/\s*\n\s*/g, ' ')} }`
  return `{\n${pad}${key}: ${raw.split('\n').join(`\n${pad}`)}\n${' '.repeat(indent * level)}}`
}

/**
 * The stages as a shell-syntax array, one stage per line block (`indent` spaces per level),
 * or on one line when `indent` is 0. Parseable again by `parsePipelineText`.
 */
export function formatPipelineShell(stages: readonly PipelineStageText[], indent = 2): string {
  if (stages.length === 0) return '[]'
  if (indent === 0) return `[${stages.map((stage) => stageShell(stage, 0, 0)).join(', ')}]`
  const pad = ' '.repeat(indent)
  const items = stages.map((stage) => pad + stageShell(stage, indent, 1))
  return `[\n${items.join(',\n')}\n]`
}

/**
 * The stages as relaxed Extended JSON (`{"$oid": …}`, `{"$date": …}`), for Copy as JSON.
 * Null when a stage does not parse.
 */
export function formatPipelineJson(stages: readonly PipelineStageText[]): string | null {
  const parsed = parsePipelineLoose(stages)
  if (!parsed) return null
  return EJSON.stringify(parsed, undefined, 2, { relaxed: true })
}

/** Like `parsePipeline` without the `$out` position check; null on the first invalid stage. */
function parsePipelineLoose(stages: readonly PipelineStageText[]): unknown[] | null {
  const out: unknown[] = []
  for (const stage of stages) {
    const result = parseStage(stage)
    if (!result.ok) return null
    out.push(result.value)
  }
  return out
}

/** A stage document `{ $op: body }` as editor text, or null when it is not a stage. */
export function stageFromDocument(value: unknown): PipelineStageText | null {
  if (!isPlainObject(value)) return null
  const keys = Object.keys(value)
  const operator = keys[0]
  if (keys.length !== 1 || operator === undefined || !isValidOperatorName(operator)) return null
  return { operator, body: formatShellValue(value[operator], 2) }
}

export type PipelineTextResult =
  { ok: true; stages: PipelineStageText[] } | { ok: false; error: Failure['error'] }

/**
 * Reads a pasted pipeline: Extended JSON (relaxed or canonical) when the text is valid JSON,
 * else shell syntax. Accepts an array of stages or a single stage document.
 */
export function parsePipelineText(text: string): PipelineTextResult {
  let value: unknown
  let parsedAsJson = false
  try {
    const json: unknown = JSON.parse(text)
    if (typeof json === 'object' && json !== null) {
      value = EJSON.deserialize(json, { relaxed: true })
      parsedAsJson = true
    }
  } catch {
    // Not JSON: shell syntax below.
  }
  if (!parsedAsJson) {
    const result = parseShellValue(text)
    if (!result.ok) return result
    value = result.value
  }
  const list = Array.isArray(value) ? value : [value]
  const stages: PipelineStageText[] = []
  for (const item of list) {
    const stage = stageFromDocument(item)
    if (!stage) return failure(AGGREGATION_ERROR_CODES.notAPipeline)
    stages.push(stage)
  }
  if (stages.length === 0) return failure(AGGREGATION_ERROR_CODES.notAPipeline)
  return { ok: true, stages }
}

/** Short one-line summary of a stage body, for the stage list and history. */
export function stageSummary(body: string, maxLength = 60): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat
}
