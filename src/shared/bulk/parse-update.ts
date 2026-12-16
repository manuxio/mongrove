/**
 * Parser of the Update field of a bulk change (features/bulk-changes.md), shared by the
 * renderer (live validation) and main (execution: main always parses the raw text again).
 *
 * The update is either a document of update operators (`{ $set: { a: 1 } }`) or an update
 * pipeline (`[{ $set: { a: "$b" } }]`). The shell parser only reads documents, so the text is
 * wrapped as the value of a field (`{u:` + newline + text + newline + `}`) and error positions
 * are moved back by the added line. Nothing is ever evaluated: see `parse-shell.ts`.
 */
import { parseShellField } from '../query/parse-shell'
import type { ParseErrorPosition, ShellParseResult } from '../types/query'
import { BULK_ERROR_CODES, UPDATE_PIPELINE_STAGES } from '../types/bulk'

export type ParsedUpdate =
  | { kind: 'operators'; value: Record<string, unknown> }
  | { kind: 'pipeline'; value: Record<string, unknown>[] }

export type UpdateParseResult =
  | { ok: true; update: ParsedUpdate }
  | { ok: false; error: { code: string; position?: ParseErrorPosition } }

const WRAP_PREFIX = '{u:\n'
const WRAP_SUFFIX = '\n}'

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function fail(code: string, position?: ParseErrorPosition): UpdateParseResult {
  return { ok: false, error: position ? { code, position } : { code } }
}

/** Maps a position in the wrapped text back to the user's text. */
function unwrapPosition(
  position: ParseErrorPosition | undefined,
  text: string
): ParseErrorPosition | undefined {
  if (!position) return undefined
  const lines = text.split(/\r\n|\r|\n|\u2028|\u2029/)
  const line = position.line - 1
  if (line < 1) return { line: 1, column: 1 }
  if (line > lines.length) {
    return { line: lines.length, column: (lines[lines.length - 1] ?? '').length + 1 }
  }
  return { line, column: position.column }
}

/** Checks the shape of a parsed update value. */
export function checkUpdateValue(value: unknown): UpdateParseResult {
  if (Array.isArray(value)) {
    if (value.length === 0) return fail(BULK_ERROR_CODES.updateRequired)
    for (const stage of value) {
      if (!isPlainObject(stage)) return fail(BULK_ERROR_CODES.pipelineStage)
      const keys = Object.keys(stage)
      const name = keys[0]
      if (
        keys.length !== 1 ||
        name === undefined ||
        !(UPDATE_PIPELINE_STAGES as readonly string[]).includes(name)
      ) {
        return fail(BULK_ERROR_CODES.pipelineStage)
      }
    }
    return { ok: true, update: { kind: 'pipeline', value: value as Record<string, unknown>[] } }
  }
  if (!isPlainObject(value)) return fail(BULK_ERROR_CODES.updateNotDocumentOrPipeline)
  const keys = Object.keys(value)
  if (keys.length === 0) return fail(BULK_ERROR_CODES.updateRequired)
  if (!keys.every((key) => key.startsWith('$'))) {
    return fail(BULK_ERROR_CODES.updateNeedsOperators)
  }
  return { ok: true, update: { kind: 'operators', value } }
}

export type ShellValueResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; position?: ParseErrorPosition } }

/**
 * Parses any single value in shell syntax (a document, an array, a string, a number, a BSON
 * helper call…): the update, a value or an aggregation expression of the change builder.
 * `notSingle` is the error code used when the text is not one value (e.g. `1}, {x: 2`).
 * Empty text is not handled here (callers decide what it means).
 */
export function parseShellValueText(text: string, notSingle: string): ShellValueResult {
  const parsed: ShellParseResult = parseShellField(WRAP_PREFIX + text + WRAP_SUFFIX, 'filter')
  if (!parsed.ok) {
    const position = unwrapPosition(parsed.error.position, text)
    return {
      ok: false,
      error: position ? { code: parsed.error.code, position } : { code: parsed.error.code }
    }
  }
  const wrapper = parsed.value
  if (!isPlainObject(wrapper) || Object.keys(wrapper).length !== 1 || !('u' in wrapper)) {
    // The text closed the wrapper early (e.g. `1}, {x: 2`): not a single value.
    return { ok: false, error: { code: notSingle } }
  }
  return { ok: true, value: wrapper['u'] }
}

/** Parses the Update field. Empty text is an error (an update is required). */
export function parseUpdateText(text: string): UpdateParseResult {
  if (text.trim() === '') return fail(BULK_ERROR_CODES.updateRequired)
  const parsed = parseShellValueText(text, BULK_ERROR_CODES.updateNotDocumentOrPipeline)
  if (!parsed.ok) return fail(parsed.error.code, parsed.error.position)
  return checkUpdateValue(parsed.value)
}

/** The update parse result in the shape of the query fields' validation. */
export function toShellParseResult(result: UpdateParseResult): ShellParseResult {
  return result.ok ? { ok: true, value: result.update.value } : result
}
