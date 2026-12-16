import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef } from './explorer'
import type { ExplainResponse, QueryOptions } from './query'

/**
 * One stage of an aggregation pipeline as typed by the user (PROJECT.md §5,
 * `features/aggregation-editor.md`): the operator chosen in the menu (`$match`, `$group`, …)
 * and its body in shell syntax (`{ status: "A" }`, `20`, `"total"`…). Main parses the body
 * again with the shared parser (`src/shared/aggregation/pipeline.ts`); it is never evaluated.
 */
export interface PipelineStageText {
  operator: string
  body: string
}

/** Common part of every aggregation request: the collection, options and enabled stages. */
export interface AggregationRequestBase extends CollectionRef, QueryOptions {
  /** Enabled stages, in order. */
  stages: PipelineStageText[]
}

/** One page of the pipeline's result. `$out` / `$merge` are refused here. */
export interface AggregateRequest extends AggregationRequestBase {
  /** Page to read (0-based): the service appends `$skip` / `$limit` to the pipeline. */
  page: number
  pageSize: number
}

export interface AggregateResponse {
  /** Canonical EJSON array of documents. */
  documents: EjsonPayload
  /** Index of the first document (0-based). */
  firstIndex: number
  /** True when at least one more document follows this page. */
  hasMore: boolean
  durationMs: number
}

/**
 * The first `limit` documents leaving `stages` (per-stage preview: the stages before the
 * selected one for its input, up to it for its output). `$out` / `$merge` are refused.
 */
export interface StagePreviewRequest extends AggregationRequestBase {
  limit: number
}

export interface StagePreviewResponse {
  documents: EjsonPayload
  durationMs: number
}

/** Number of documents the pipeline returns (`$count` appended). */
export type AggregateCountRequest = AggregationRequestBase

export interface AggregateCountResponse {
  count: number
  durationMs: number
}

/** explain("executionStats") of the pipeline. `$out` / `$merge` are refused. */
export type AggregateExplainRequest = AggregationRequestBase

export type AggregateExplainResponse = ExplainResponse

/**
 * Runs a pipeline whose last stage is `$out` or `$merge`, after the user confirmed it in the
 * UI. Needs write access in server mode.
 */
export interface AggregateWriteRequest extends AggregationRequestBase {
  /**
   * The name of the collection written to, typed by the user: required when the connection
   * asks for typed confirmations (`appearance.typedConfirmation`).
   */
  confirmName?: string
}

export interface AggregateWriteResponse {
  /** Namespace written to, `database.collection`. */
  target: string
  durationMs: number
}

export interface AggregationCancelRequest {
  operationId: string
}

/** Preview sizes offered for the per-stage preview. */
export const PREVIEW_SIZES = [3, 5, 10, 20, 50] as const
/** Largest preview the service accepts. */
export const MAX_PREVIEW_SIZE = 100
/** Most stages accepted in one pipeline (defensive bound). */
export const MAX_PIPELINE_STAGES = 500
