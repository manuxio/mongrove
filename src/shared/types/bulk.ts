/**
 * Bulk changes by query (features/bulk-changes.md): `updateMany` / `deleteMany` with the
 * filter of a query tab, a preview before confirming and a result summary.
 *
 * Filters and updates travel as the raw shell-syntax texts: main parses them again with the
 * shared parser (never trusts the renderer, never evaluates them). Documents in responses are
 * canonical EJSON payloads.
 */
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef } from './explorer'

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
  durationMs: number
}

export interface BulkUpdateRequest extends CollectionRef, BulkOperationOptions {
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
}

export interface BulkDeleteRequest extends CollectionRef, BulkOperationOptions {
  filter: string
  /** As in `BulkUpdateRequest`. */
  confirmName?: string
}

export interface BulkDeleteResponse {
  deletedCount: number
  durationMs: number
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
  confirmationRequired: 'bulk:errors.confirmationRequired'
} as const

/** Codes of `BulkPreviewIssue` (keys of the `bulk` namespace). */
export const BULK_PREVIEW_ISSUES = {
  unsupportedOperator: 'bulk:previewIssue.unsupportedOperator',
  unsupportedModifier: 'bulk:previewIssue.unsupportedModifier',
  positionalPath: 'bulk:previewIssue.positionalPath',
  numericPath: 'bulk:previewIssue.numericPath'
} as const
