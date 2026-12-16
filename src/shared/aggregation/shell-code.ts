/**
 * The pipeline as MongoDB Shell code for the aggregation editor's Query Code tab:
 * `db.getSiblingDB("shop").getCollection("orders").aggregate([ … ], { … })`. Stages that do
 * not parse are copied as typed, like the query tab does with its fields.
 */
import { formatShellValue, quoteShellString } from '../query/shell-format'
import type { PipelineStageText } from '../types/aggregation'
import { aggregateCodeOptions, aggregateOptionsDocument } from './code/common'
import type { ParsedAggregationOptions } from './options'
import { formatPipelineShell } from './pipeline'

export interface AggregateShellTarget {
  database: string
  collection: string
}

/** Width under which the options document stays on the line of the closing `]`. */
const MAX_WIDTH = 80

export function buildAggregateShellCode(
  target: AggregateShellTarget,
  stages: readonly PipelineStageText[],
  options?: ParsedAggregationOptions
): string {
  const collection =
    `db.getSiblingDB(${quoteShellString(target.database)})` +
    `.getCollection(${quoteShellString(target.collection)})`
  const pipeline = formatPipelineShell(stages, 2)
  const list = aggregateCodeOptions(options)
  if (list.length === 0) return `${collection}.aggregate(${pipeline})`

  const document = aggregateOptionsDocument(list)
  const lastLine = `${collection}.aggregate(${pipeline}`.split('\n').pop() ?? ''
  const inline = formatShellValue(document)
  const fits = lastLine.length + inline.length + 3 <= MAX_WIDTH
  return `${collection}.aggregate(${pipeline}, ${fits ? inline : formatShellValue(document, 2)})`
}
