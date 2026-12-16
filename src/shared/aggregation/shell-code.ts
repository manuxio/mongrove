/**
 * The pipeline as MongoDB Shell code for the aggregation editor's Query Code tab:
 * `db.getSiblingDB("shop").getCollection("orders").aggregate([ … ])`. Stages that do not
 * parse are copied as typed, like the query tab does with its fields.
 */
import { quoteShellString } from '../query/shell-format'
import type { PipelineStageText } from '../types/aggregation'
import { formatPipelineShell } from './pipeline'

export interface AggregateShellTarget {
  database: string
  collection: string
}

export function buildAggregateShellCode(
  target: AggregateShellTarget,
  stages: readonly PipelineStageText[]
): string {
  const collection =
    `db.getSiblingDB(${quoteShellString(target.database)})` +
    `.getCollection(${quoteShellString(target.collection)})`
  return `${collection}.aggregate(${formatPipelineShell(stages, 2)})`
}
