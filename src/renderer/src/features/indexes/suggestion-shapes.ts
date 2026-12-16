/**
 * Query shapes for the index suggestion (features/index-suggestions.md) from what the
 * query tab and the aggregation editor hold: shell-syntax text, parsed safely (never
 * evaluated). Null when the text does not parse.
 */
import { parsePipeline } from '@shared/aggregation/pipeline'
import { queryShapeFromPipeline, type QueryShape } from '@shared/indexes/suggest'
import { parseShellField } from '@shared/query/parse-shell'
import type { PipelineStageText } from '@shared/types/aggregation'
import type { QueryText } from '@shared/types/query'

function isDoc(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Filter and sort of a find. */
export function shapeFromQueryText(query: QueryText | null): QueryShape | null {
  if (!query) return null
  const filter = parseShellField(query.filter, 'filter')
  const sort = parseShellField(query.sort, 'sort')
  if (!filter.ok || !sort.ok) return null
  return {
    ...(isDoc(filter.value) ? { filter: filter.value } : {}),
    ...(isDoc(sort.value) ? { sort: sort.value } : {})
  }
}

/** Leading $match / $sort of a pipeline. */
export function shapeFromStages(stages: readonly PipelineStageText[] | null): QueryShape | null {
  if (!stages) return null
  const parsed = parsePipeline(stages)
  return parsed.ok ? queryShapeFromPipeline(parsed.pipeline) : null
}
