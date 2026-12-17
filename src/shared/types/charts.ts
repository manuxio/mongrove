import type { EjsonPayload } from '../bson-serialize'
import type { AggregationOptionsText, PipelineStageText } from './aggregation'
import type { CollectionRef } from './explorer'
import type { QueryOptions, QueryText } from './query'

/** Most documents a chart reads (features/query-charts.md, "Large data"). */
export const MAX_CHART_DOCUMENTS = 100_000
/** Default of the Chart view's "Max documents". */
export const DEFAULT_CHART_DOCUMENTS = 1_000
/** Most fields a chart projects. */
export const MAX_CHART_FIELDS = 32
/** Longest field path accepted in a chart request. */
export const MAX_CHART_FIELD_LENGTH = 1024

/**
 * Where a chart's documents come from: the query tab's query (filter, projection and sort as
 * typed, parsed again in main) or the aggregation tab's pipeline and options.
 */
export type ChartSource =
  | { kind: 'find'; query: QueryText }
  | { kind: 'aggregate'; stages: PipelineStageText[]; options?: AggregationOptionsText }

export interface ChartSort {
  /** Dotted field path. */
  field: string
  direction: 1 | -1
}

/**
 * The documents of a chart (`charts:read`): the source's documents, sorted by `sort` when
 * given (otherwise the query's own sort), at most `limit`, with only `fields` projected (plus
 * `_id`) when given. Aggregations get `$sort` / `$limit` / `$project` appended and refuse
 * `$out` / `$merge`. Cancel with `charts:cancel` and the same operation id.
 */
export interface ChartReadRequest extends CollectionRef, QueryOptions {
  source: ChartSource
  /** Fields to read (dotted paths); absent = every field (the query's projection for a find). */
  fields?: string[]
  sort?: ChartSort
  /** 1 … MAX_CHART_DOCUMENTS. */
  limit: number
}

export interface ChartReadResponse {
  /** Canonical EJSON array of documents. */
  documents: EjsonPayload
  durationMs: number
}

export interface ChartCancelRequest {
  operationId: string
}
