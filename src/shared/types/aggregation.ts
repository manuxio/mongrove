import type { EjsonPayload } from '../bson-serialize'
import type { ExplainVerbosity } from './explain'
import type { CollectionRef } from './explorer'
import type { ExplainResponse, PageProgress, PageReadOptions, QueryOptions } from './query'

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

/**
 * The aggregate command's options set in the editor's Options panel, as typed. Main parses the
 * document fields again with the shared parser (`src/shared/aggregation/options.ts`).
 * Timeout and read preference are separate (`QueryOptions`, in the toolbar).
 */
export interface AggregationOptionsText {
  /** Lets stages spill to disk. On by default. */
  allowDiskUse: boolean
  /** Collation document in shell syntax; empty = none. */
  collation: string
  /** Index name, or key-pattern document in shell syntax; empty = none. */
  hint: string
  /** Variables document (`let`, MongoDB 5.0+) in shell syntax; empty = none. */
  let: string
  /** Skips document validation on the `$out` / `$merge` target (write runs only). */
  bypassDocumentValidation: boolean
}

export const DEFAULT_AGGREGATION_OPTIONS: Readonly<AggregationOptionsText> = {
  allowDiskUse: true,
  collation: '',
  hint: '',
  let: '',
  bypassDocumentValidation: false
}

/** Common part of every aggregation request: the collection, options and enabled stages. */
export interface AggregationRequestBase extends CollectionRef, QueryOptions {
  /** Enabled stages, in order. */
  stages: PipelineStageText[]
  /** Options panel; absent = `DEFAULT_AGGREGATION_OPTIONS`. */
  options?: AggregationOptionsText
}

/** One page of the pipeline's result. `$out` / `$merge` are refused here. */
export interface AggregateRequest extends AggregationRequestBase, PageReadOptions {
  /** Page to read (0-based): the service appends `$skip` / `$limit` to the pipeline. */
  page: number
  pageSize: number
}

export interface AggregateResponse extends PageProgress {
  /** Canonical EJSON array of documents. */
  documents: EjsonPayload
  /** Index of the first document (0-based). */
  firstIndex: number
  /** True when at least one more document follows the returned ones. */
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
export interface AggregateExplainRequest extends AggregationRequestBase {
  /** Default `executionStats`; `allPlansExecution` adds trial stats of rejected plans. */
  verbosity?: ExplainVerbosity
}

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
