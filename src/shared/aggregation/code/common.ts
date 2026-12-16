/**
 * Shared pieces of the aggregation Query Code generators (`features/aggregation-editor.md`):
 * the pipeline as code for the official drivers, in the languages of the query tab's Query
 * Code (`features/query-code-languages.md`).
 */
import type { PipelineStageText } from '../../types/aggregation'
import type { ParsedAggregationOptions } from '../options'
import { parseStage } from '../pipeline'

export type { CodeTarget } from '../../query/code/common'

/**
 * Comments written into the generated code. They are user-visible text, so the caller passes
 * them already translated.
 */
export interface AggregateCodeComments {
  /** Above the placeholder connection string, e.g. "Replace with your connection string." */
  connectionString: string
  /**
   * In place of a stage that does not parse, e.g. "Stage 2 ($group) has a syntax error; it is
   * left out." `number` is 1-based.
   */
  invalidStage: (number: number, operator: string) => string
}

/** A stage ready for a generator: its document, or `invalid` (a comment is written instead). */
export type ParsedCodeStage =
  | { state: 'value'; value: Record<string, unknown> }
  | { state: 'invalid'; number: number; operator: string }

/** An aggregate option a generator writes (only the ones that change the command). */
export type AggregateCodeOption =
  | { name: 'allowDiskUse' | 'bypassDocumentValidation'; value: true }
  | { name: 'collation' | 'let'; value: Record<string, unknown> }
  | { name: 'hint'; value: string | Record<string, unknown> }

/**
 * The options to write, in a fixed order: `allowDiskUse` and `bypassDocumentValidation` when
 * true, `collation`, `hint` and `let` when set. Empty when there are none (the code is then the
 * same as without options).
 */
export function aggregateCodeOptions(options?: ParsedAggregationOptions): AggregateCodeOption[] {
  if (options === undefined) return []
  const list: AggregateCodeOption[] = []
  if (options.allowDiskUse) list.push({ name: 'allowDiskUse', value: true })
  if (options.collation !== undefined) list.push({ name: 'collation', value: options.collation })
  if (options.hint !== undefined) list.push({ name: 'hint', value: options.hint })
  if (options.let !== undefined) list.push({ name: 'let', value: options.let })
  if (options.bypassDocumentValidation) {
    list.push({ name: 'bypassDocumentValidation', value: true })
  }
  return list
}

/** The options as one document, keyed by their command names. */
export function aggregateOptionsDocument(
  options: readonly AggregateCodeOption[]
): Record<string, unknown> {
  return Object.fromEntries(options.map((option) => [option.name, option.value]))
}

/** Parses the (enabled) stages for code generation; invalid stages are kept as markers. */
export function parseStagesForCode(stages: readonly PipelineStageText[]): ParsedCodeStage[] {
  return stages.map((stage, index) => {
    const result = parseStage(stage)
    return result.ok
      ? { state: 'value', value: result.value as Record<string, unknown> }
      : { state: 'invalid', number: index + 1, operator: stage.operator }
  })
}
