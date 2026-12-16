/**
 * Ways into the aggregation editor (features/aggregation-editor.md): from the query tab
 * ("Open query in… → Aggregation editor") and from an `aggregate` history entry.
 */
import { hasWriteStage, parsePipelineText } from '@shared/aggregation/pipeline'
import type { PipelineStageText } from '@shared/types/aggregation'
import type { CollectionRef } from '@shared/types/explorer'
import { useConnectionsStore } from '../connections/store'
import type { QueryFields } from '../query/state'
import { useTabsStore } from '../tabs/store'
import { stagesFromTexts } from './state'

/** Non-empty text of a field; "{}" and blanks count as empty. */
function present(text: string): string | null {
  const trimmed = text.trim()
  return trimmed === '' || /^\{\s*\}$/.test(trimmed) ? null : trimmed
}

function positive(text: string): string | null {
  const trimmed = text.trim()
  return /^\d+$/.test(trimmed) && Number(trimmed) > 0 ? String(Number(trimmed)) : null
}

/**
 * The query tab's fields as pipeline stages, in the order find applies them: filter →
 * `$match`, sort → `$sort`, skip → `$skip`, limit → `$limit`, projection → `$project`.
 * Texts are kept as typed (they use the same shell syntax).
 */
export function queryToStages(fields: QueryFields): PipelineStageText[] {
  const stages: PipelineStageText[] = []
  const filter = present(fields.filter)
  const sort = present(fields.sort)
  const skip = positive(fields.skip)
  const limit = positive(fields.limit)
  const projection = present(fields.projection)
  stages.push({ operator: '$match', body: filter ?? '{}' })
  if (sort) stages.push({ operator: '$sort', body: sort })
  if (skip) stages.push({ operator: '$skip', body: skip })
  if (limit) stages.push({ operator: '$limit', body: limit })
  if (projection) stages.push({ operator: '$project', body: projection })
  return stages
}

/** Opens a new aggregation tab with the query of a query tab. */
export function openQueryInAggregation(ref: CollectionRef, fields: QueryFields): string {
  return useTabsStore.getState().openAggregationTab(ref, {
    stages: stagesFromTexts(queryToStages(fields))
  })
}

/**
 * Reopens an `aggregate` history entry in a new aggregation tab (connecting first when
 * needed). It runs at once unless it writes ($out / $merge ask for confirmation instead).
 * Returns false when the text is not a pipeline or the connection cannot be opened.
 */
export async function openPipelineFromHistory(ref: CollectionRef, text: string): Promise<boolean> {
  const parsed = parsePipelineText(text)
  if (!parsed.ok) return false
  const connections = useConnectionsStore.getState()
  if (connections.statuses[ref.connectionId]?.state !== 'connected') {
    await connections.connect(ref.connectionId, { silent: true })
    if (useConnectionsStore.getState().statuses[ref.connectionId]?.state !== 'connected') {
      return false
    }
  }
  useTabsStore.getState().openAggregationTab(ref, {
    stages: stagesFromTexts(parsed.stages),
    autoRun: !hasWriteStage(parsed.stages)
  })
  return true
}
