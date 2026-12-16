/**
 * Printing of the pipeline list shared by the aggregation Query Code generators: one stage per
 * line block, with a line comment in place of each stage that does not parse.
 */
import { commentText } from '../../query/code/common'
import type { AggregateCodeComments, ParsedCodeStage } from './common'

/** The comment text written in place of an invalid stage (single line). */
export function invalidStageText(
  stage: Extract<ParsedCodeStage, { state: 'invalid' }>,
  comments: AggregateCodeComments
): string {
  return commentText(comments.invalidStage(stage.number, stage.operator))
}

export interface StageListLayout {
  /** Printed before the first stage, e.g. `[` or `vec![`. */
  open: string
  /** Printed on its own line after the last stage, e.g. `]`. */
  close: string
  /** Indentation of the line the list starts on (and of the closing bracket). */
  indent: string
  /** One indentation step (stages are at `indent + step`). */
  step: string
  /** Line comment marker: `//` or `#`. */
  comment: string
  /** A comma after the last stage too. */
  trailingComma: boolean
}

/**
 * The stages as a bracketed list, one stage per line (always multi-line when not empty).
 * `printStage` prints a stage document starting at column `indent.length` (its continuation
 * lines carry their own indentation). An empty list is `open + close`.
 */
export function printStageList(
  stages: readonly ParsedCodeStage[],
  comments: AggregateCodeComments,
  layout: StageListLayout,
  printStage: (value: Record<string, unknown>, indent: string) => string
): string {
  if (stages.length === 0) return layout.open + layout.close
  const inner = layout.indent + layout.step
  let lastStage = -1
  stages.forEach((stage, index) => {
    if (stage.state === 'value') lastStage = index
  })
  const lines = stages.map((stage, index) => {
    if (stage.state === 'invalid') {
      return `${inner}${layout.comment} ${invalidStageText(stage, comments)}`
    }
    const comma = layout.trailingComma || index < lastStage ? ',' : ''
    return `${inner}${printStage(stage.value, inner)}${comma}`
  })
  return `${layout.open}\n${lines.join('\n')}\n${layout.indent}${layout.close}`
}
