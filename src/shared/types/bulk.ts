/**
 * Bulk changes by query (features/bulk-changes.md): `updateMany` / `deleteMany` with the
 * filter of a query tab, a preview before confirming and a result summary.
 *
 * Filters and updates travel as the raw shell-syntax texts: main parses them again with the
 * shared parser (never trusts the renderer, never evaluates them). Documents in responses are
 * canonical EJSON payloads.
 */
import type { WriteErrorDetails } from './write-errors'
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef } from './explorer'
import type { JobDownload } from './import-export'

export const BULK_KINDS = ['update', 'delete'] as const
export type BulkKind = (typeof BULK_KINDS)[number]

/** Options shared by the bulk requests. */
export interface BulkOperationOptions {
  /**
   * Id chosen by the renderer, used by `bulk:cancel` to stop this operation. Must be unique
   * among the running bulk operations.
   */
  operationId: string
}

export interface BulkPreviewRequest extends CollectionRef, BulkOperationOptions {
  kind: BulkKind
  /** Filter in shell syntax (empty text = `{}`: every document). */
  filter: string
  /** Update document or pipeline in shell syntax; required when `kind` is `update`. */
  update?: string
  /** Number of sample documents (1 to MAX_BULK_SAMPLES; default DEFAULT_BULK_SAMPLES). */
  sampleSize?: number
  /** Time limit of the preview reads in ms; 0 = none. */
  maxTimeMS?: number
  /**
   * Which matching documents are sampled: `first` (default) the first ones in `_id` order,
   * `random` a `$sample` of the matching documents.
   */
  sampleOrder?: BulkSampleOrder
}

export const BULK_SAMPLE_ORDERS = ['first', 'random'] as const
export type BulkSampleOrder = (typeof BULK_SAMPLE_ORDERS)[number]

/** The server refused to compute the "after" document of one sample (e.g. a `$convert`). */
export interface BulkSampleError {
  /** Index of the sample in `samples`. */
  index: number
  /** i18n code (`errors:query.*`), as the query errors. */
  code: string
  /** Server message; data, shown as it is. */
  message: string
}

/** Why the "after" side of the preview could not be computed (the change can still run). */
export interface BulkPreviewIssue {
  /** i18n key (namespace `bulk`). */
  code: string
  /** Operator, modifier or path concerned; data, shown as it is. */
  detail?: string
}

export interface BulkPreviewResponse {
  /** Documents matching the filter (countDocuments). */
  matchedCount: number
  /** True when the filter is empty (`{}`): the change touches every document. */
  emptyFilter: boolean
  /**
   * Canonical EJSON array of `{ before: Document, after: Document | null }` (at most
   * `sampleSize` items). `after` is null for deletes, when the preview of the update is not
   * available (`issue`), or when the document disappeared between the two reads.
   */
  samples: EjsonPayload
  /** Set for updates whose "after" cannot be previewed. */
  issue?: BulkPreviewIssue
  /**
   * Samples whose "after" the server could not compute (their `after` is null). The other
   * samples are still previewed.
   */
  sampleErrors: BulkSampleError[]
  durationMs: number
}

/** Live number of matching documents (`bulk:count`), while the filter is edited. */
export interface BulkCountRequest extends CollectionRef, BulkOperationOptions {
  filter: string
  /** Time limit in ms; 0 = none. */
  maxTimeMS?: number
}

export interface BulkCountResponse {
  count: number
  /** True when the filter is empty (`{}`). */
  emptyFilter: boolean
  durationMs: number
}

/**
 * Batched run (update or delete): the matching `_id`s are read in `_id` order and the change
 * is applied to `batchSize` of them at a time (`{ $and: [filter, { _id: { $in: batch } }] }`),
 * so a long change shows progress and can be stopped between batches. Without it the change
 * is one `updateMany` / `deleteMany`.
 */
export interface BulkBatchOptions {
  /** MIN_BULK_BATCH_SIZE to MAX_BULK_BATCH_SIZE; absent = one single operation. */
  batchSize?: number
}

export const DEFAULT_BULK_BATCH_SIZE = 1000
export const MIN_BULK_BATCH_SIZE = 1
export const MAX_BULK_BATCH_SIZE = 100_000

/** A batch the server refused; the run goes on with the next batch. */
export interface BulkBatchError {
  /** i18n code (document or query error codes). */
  code: string
  /** Server message; data. */
  message: string
  /** Documents in the failed batch (some of them may have been changed). */
  documents: number
  /** Duplicate key index and value, or validation `errInfo`, when the server gave them. */
  details?: WriteErrorDetails
}

/** Batched runs only: what happened batch by batch. */
export interface BulkBatchSummary {
  batches: number
  /** Batches the server refused (see `errors`). */
  failedBatches: number
  /** Documents in failed batches. */
  failedDocuments: number
  /** The first errors (at most MAX_BULK_BATCH_ERRORS). */
  errors: BulkBatchError[]
  /** True when the run was stopped between batches (Stop): the counts are partial. */
  stopped: boolean
}

export const MAX_BULK_BATCH_ERRORS = 20

/** `bulk:progress`: state of a running batched change (polled by the renderer). */
export interface BulkProgressRequest {
  operationId: string
}

export interface BulkProgress {
  /** Documents whose batch has been sent (done or failed). */
  processed: number
  matched: number
  modified: number
  deleted: number
  batches: number
  failedBatches: number
}

export interface BulkUpdateRequest extends CollectionRef, BulkOperationOptions, BulkBatchOptions {
  filter: string
  update: string
  /**
   * The collection name as typed by the user. Required (and must equal `collection`) when
   * the connection has *Typed confirmation* on.
   */
  confirmName?: string
}

export interface BulkUpdateResponse {
  matchedCount: number
  modifiedCount: number
  durationMs: number
  /** Batched runs only. */
  batch?: BulkBatchSummary
}

export interface BulkDeleteRequest extends CollectionRef, BulkOperationOptions, BulkBatchOptions {
  filter: string
  /** As in `BulkUpdateRequest`. */
  confirmName?: string
}

export interface BulkDeleteResponse {
  deletedCount: number
  durationMs: number
  /** Batched runs only. */
  batch?: BulkBatchSummary
}

/**
 * `bulk:backup`: writes every document matching the filter to a file, as a JSON array of
 * canonical EJSON documents (every BSON type kept), before a change. Desktop: `path` is a file
 * chosen in the native save dialog (`dialog:saveFile`, which grants it). Server mode: no
 * `path`; the file is offered as a download (`download`).
 */
export interface BulkBackupRequest extends CollectionRef, BulkOperationOptions {
  filter: string
  /** Desktop only: the granted path to write. */
  path?: string
  /** Server mode: name of the downloaded file (no folder). */
  fileName?: string
}

export interface BulkBackupResponse {
  /** Documents written. */
  documents: number
  /** Size of the file in bytes. */
  bytes: number
  durationMs: number
  /** Desktop: the file written. */
  path?: string
  /** Server mode: the download of the file (`GET /api/transfers/download/<token>`). */
  download?: JobDownload
}

export interface BulkCancelRequest {
  operationId: string
}

export const DEFAULT_BULK_SAMPLES = 5
export const MAX_BULK_SAMPLES = 20

/**
 * Stages allowed in an update pipeline (the server accepts only these in `updateMany`).
 * Checked before the preview runs the pipeline as an aggregation, so that a stage that
 * writes (`$out`, `$merge`) can never be executed by a preview.
 */
export const UPDATE_PIPELINE_STAGES = [
  '$addFields',
  '$set',
  '$project',
  '$unset',
  '$replaceRoot',
  '$replaceWith'
] as const

/** Error codes (i18n keys) of the bulk channels and of the update parser. */
export const BULK_ERROR_CODES = {
  /** The update text is empty. */
  updateRequired: 'bulk:errors.updateRequired',
  /** The update must be a document of update operators or a pipeline (array). */
  updateNotDocumentOrPipeline: 'bulk:errors.updateNotDocumentOrPipeline',
  /** An update document without `$` operators (a replacement) is not allowed. */
  updateNeedsOperators: 'bulk:errors.updateNeedsOperators',
  /** A pipeline stage that `updateMany` does not accept. */
  pipelineStage: 'bulk:errors.pipelineStage',
  /** Typed confirmation missing or wrong. */
  confirmationRequired: 'bulk:errors.confirmationRequired',
  /** The backup file cannot be written there (path not chosen in the dialog, no download). */
  backupDestination: 'bulk:errors.backupDestination',
  /** Writing the backup file failed (disk full, permissions…). */
  backupFailed: 'bulk:errors.backupFailed'
} as const

/** Codes of `BulkPreviewIssue` (keys of the `bulk` namespace). */
export const BULK_PREVIEW_ISSUES = {
  unsupportedOperator: 'bulk:previewIssue.unsupportedOperator',
  unsupportedModifier: 'bulk:previewIssue.unsupportedModifier',
  positionalPath: 'bulk:previewIssue.positionalPath',
  numericPath: 'bulk:previewIssue.numericPath'
} as const
