/**
 * Parses an aggregation pipeline typed in shell syntax (`[{ $match: { a: 1 } }]`) for the
 * *Create view* dialog. Uses the safe shell parser of the query fields (never evaluates
 * code): the text is wrapped in a document so that the parser accepts an array, and error
 * positions are mapped back to the typed text.
 */
import { parseShellField } from '../query/parse-shell'
import type { ParseErrorPosition } from '../types/query'
import { DATABASE_ADMIN_ERROR_CODES } from '../types/database-admin'

export type PipelineParseResult =
  | { ok: true; value: Record<string, unknown>[] }
  | { ok: false; error: { code: string; position?: ParseErrorPosition } }

const PREFIX = '{p:'
const SUFFIX = '\n}'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function mapPosition(position: ParseErrorPosition, text: string): ParseErrorPosition {
  const lines = text.split(/\r\n|\r|\n|\u2028|\u2029/)
  if (position.line > lines.length) {
    return { line: lines.length, column: (lines[lines.length - 1] ?? '').length + 1 }
  }
  if (position.line === 1) {
    return { line: 1, column: Math.max(1, position.column - PREFIX.length) }
  }
  return position
}

/** Empty text is an empty pipeline. */
export function parseShellPipeline(text: string): PipelineParseResult {
  if (text.trim() === '') return { ok: true, value: [] }
  const parsed = parseShellField(PREFIX + text + SUFFIX, 'filter')
  if (!parsed.ok) {
    const { code, position } = parsed.error
    return {
      ok: false,
      error: position ? { code, position: mapPosition(position, text) } : { code }
    }
  }
  const stages = (parsed.value as { p?: unknown }).p
  if (!Array.isArray(stages) || !stages.every(isPlainObject)) {
    return { ok: false, error: { code: DATABASE_ADMIN_ERROR_CODES.pipelineNotArray } }
  }
  return { ok: true, value: stages }
}
