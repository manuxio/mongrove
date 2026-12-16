/**
 * Aggregation Query Code (`features/aggregation-editor.md`): the pipeline as code in the
 * MongoDB Shell or a driver language, in the languages of the query tab's Query Code
 * (`features/query-code-languages.md`).
 */
import type { QueryCodeLanguage } from '../../query/code/index'
import type { PipelineStageText } from '../../types/aggregation'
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
 */
export function buildAggregateCode(
  language: QueryCodeLanguage,
  target: CodeTarget,
  stages: readonly PipelineStageText[],
  comments: AggregateCodeComments
): string {
  if (language === 'shell') return buildAggregateShellCode(target, stages)
  const parsed = parseStagesForCode(stages)
  switch (language) {
    case 'node':
      return buildAggregateNodeCode(target, parsed, comments)
    case 'python':
      return buildAggregatePythonCode(target, parsed, comments)
    case 'php':
      return buildAggregatePhpCode(target, parsed, comments)
    case 'csharp':
      return buildAggregateCSharpCode(target, parsed, comments)
    case 'java':
      return buildAggregateJavaCode(target, parsed, comments)
    case 'rust':
      return buildAggregateRustCode(target, parsed, comments)
    case 'go':
      return buildAggregateGoCode(target, parsed, comments)
    case 'c':
      return buildAggregateCCode(target, parsed, comments)
    case 'cpp':
      return buildAggregateCppCode(target, parsed, comments)
  }
}
