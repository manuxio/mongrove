/**
 * Parsing of the aggregation editor's Options panel (`features/aggregation-editor.md`):
 * collation, hint and `let` are typed in shell syntax and parsed with the same safe parser as
 * the stages (never `eval`). Shared by the renderer (live validation, Query Code) and main
 * (main always parses the texts again).
 */
import { DEFAULT_AGGREGATION_OPTIONS, type AggregationOptionsText } from '../types/aggregation'
import type { ShellParseResult } from '../types/query'
import { AGGREGATION_ERROR_CODES } from './error-codes'
import { parseShellValue } from './pipeline'

/** The options ready for the driver. Absent fields are not sent. */
export interface ParsedAggregationOptions {
  allowDiskUse: boolean
  collation?: Record<string, unknown>
  /** Index name or key-pattern document. */
  hint?: string | Record<string, unknown>
  let?: Record<string, unknown>
  bypassDocumentValidation: boolean
}

/** The options typed as text, in the order the panel shows them. */
export const AGGREGATION_OPTION_FIELDS = ['collation', 'hint', 'let'] as const
export type AggregationOptionField = (typeof AGGREGATION_OPTION_FIELDS)[number]

export type AggregationOptionsParseResult =
  | { ok: true; value: ParsedAggregationOptions }
  | {
      ok: false
      field: AggregationOptionField
      error: Extract<ShellParseResult, { ok: false }>['error']
    }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if (typeof (value as { _bsontype?: unknown })._bsontype === 'string') return false
  return Object.prototype.toString.call(value) === '[object Object]'
}

/**
 * Parses one text option. Empty text is valid and means "not set" (`value: undefined`).
 * - `collation`, `let`: a document.
 * - `hint`: a document (`{ status: 1 }`), a quoted string, or a bare index name (`status_1`).
 */
export function parseAggregationOption(
  field: AggregationOptionField,
  text: string
): ShellParseResult {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, value: undefined }
  if (field === 'hint') {
    const first = trimmed[0]
    if (first !== '{' && first !== '"' && first !== "'") return { ok: true, value: trimmed }
    const result = parseShellValue(text)
    if (!result.ok) return result
    if (typeof result.value === 'string') {
      return result.value.trim() === ''
        ? { ok: false, error: { code: AGGREGATION_ERROR_CODES.expectedHint } }
        : result
    }
    if (isPlainObject(result.value) && Object.keys(result.value).length > 0) return result
    return { ok: false, error: { code: AGGREGATION_ERROR_CODES.expectedHint } }
  }
  const result = parseShellValue(text)
  if (!result.ok) return result
  if (!isPlainObject(result.value)) {
    return { ok: false, error: { code: AGGREGATION_ERROR_CODES.expectedDocument } }
  }
  return result
}

/** Parses every option; the first field that does not parse is reported. */
export function parseAggregationOptions(
  options: AggregationOptionsText = DEFAULT_AGGREGATION_OPTIONS
): AggregationOptionsParseResult {
  const value: ParsedAggregationOptions = {
    allowDiskUse: options.allowDiskUse,
    bypassDocumentValidation: options.bypassDocumentValidation
  }
  for (const field of AGGREGATION_OPTION_FIELDS) {
    const result = parseAggregationOption(field, options[field])
    if (!result.ok) return { ok: false, field, error: result.error }
    if (result.value === undefined) continue
    if (field === 'hint') value.hint = result.value as string | Record<string, unknown>
    else value[field] = result.value as Record<string, unknown>
  }
  return { ok: true, value }
}

/** Number of options that differ from the defaults (badge on the toolbar button). */
export function changedAggregationOptions(options: AggregationOptionsText): number {
  let count = 0
  if (options.allowDiskUse !== DEFAULT_AGGREGATION_OPTIONS.allowDiskUse) count += 1
  if (options.bypassDocumentValidation !== DEFAULT_AGGREGATION_OPTIONS.bypassDocumentValidation) {
    count += 1
  }
  for (const field of AGGREGATION_OPTION_FIELDS) if (options[field].trim() !== '') count += 1
  return count
}
