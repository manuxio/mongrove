/**
 * Shared pieces of the aggregation Query Code generators (`features/aggregation-editor.md`):
 * the pipeline as code for the official drivers, in the languages of the query tab's Query
 * Code (`features/query-code-languages.md`).
 */
import type { PipelineStageText } from '../../types/aggregation'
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

/** Parses the (enabled) stages for code generation; invalid stages are kept as markers. */
export function parseStagesForCode(stages: readonly PipelineStageText[]): ParsedCodeStage[] {
  return stages.map((stage, index) => {
    const result = parseStage(stage)
    return result.ok
      ? { state: 'value', value: result.value as Record<string, unknown> }
      : { state: 'invalid', number: index + 1, operator: stage.operator }
  })
}
