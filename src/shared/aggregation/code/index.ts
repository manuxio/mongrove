/**
 * Aggregation Query Code (`features/aggregation-editor.md`): the pipeline as code in the
 * MongoDB Shell or a driver language, in the languages of the query tab's Query Code
 * (`features/query-code-languages.md`).
 */
import type { QueryCodeLanguage } from '../../query/code/index'
import type { PipelineStageText } from '../../types/aggregation'
import type { ParsedAggregationOptions } from '../options'
import { buildAggregateShellCode } from '../shell-code'
import { buildAggregateCCode } from './c'
import { parseStagesForCode, type AggregateCodeComments, type CodeTarget } from './common'
import { buildAggregateCppCode } from './cpp'
import { buildAggregateCSharpCode } from './csharp'
import { buildAggregateGoCode } from './go'
import { buildAggregateJavaCode } from './java'
import { buildAggregateNodeCode } from './node'
import { buildAggregatePhpCode } from './php'
import { buildAggregatePythonCode } from './python'
import { buildAggregateRustCode } from './rust'

export type { AggregateCodeComments, CodeTarget } from './common'

/**
 * The code for `language`. The shell keeps a stage that does not parse as typed; the driver
 * languages write `comments.invalidStage` in its place and leave it out of the pipeline.
 * `options` (the Options panel, parsed) adds the aggregate options that change the command:
 * `allowDiskUse` / `bypassDocumentValidation` when true, `collation`, `hint`, `let` when set.
 */
export function buildAggregateCode(
  language: QueryCodeLanguage,
  target: CodeTarget,
  stages: readonly PipelineStageText[],
  comments: AggregateCodeComments,
  options?: ParsedAggregationOptions
): string {
  if (language === 'shell') return buildAggregateShellCode(target, stages, options)
  const parsed = parseStagesForCode(stages)
  switch (language) {
    case 'node':
      return buildAggregateNodeCode(target, parsed, comments, options)
    case 'python':
      return buildAggregatePythonCode(target, parsed, comments, options)
    case 'php':
      return buildAggregatePhpCode(target, parsed, comments, options)
    case 'csharp':
      return buildAggregateCSharpCode(target, parsed, comments, options)
    case 'java':
      return buildAggregateJavaCode(target, parsed, comments, options)
    case 'rust':
      return buildAggregateRustCode(target, parsed, comments, options)
    case 'go':
      return buildAggregateGoCode(target, parsed, comments, options)
    case 'c':
      return buildAggregateCCode(target, parsed, comments, options)
    case 'cpp':
      return buildAggregateCppCode(target, parsed, comments, options)
  }
}
