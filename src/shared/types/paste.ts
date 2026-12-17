/**
 * Paste documents (features/paste-documents.md). Documents travel as canonical EJSON, as in
 * every other documents channel.
 */
import type { WriteErrorDetails } from './write-errors'
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef } from './explorer'

/**
 * How existing `_id` values are treated:
 * - `stop`: keep them, stop on the first error (duplicate `_id`);
 * - `skip`: keep them, skip documents whose `_id` already exists (default);
 * - `replace`: keep them, replace documents whose `_id` already exists;
 * - `generate`: a new `_id` for every document.
 * Documents without `_id` always get a new one.
 */
export const PASTE_ID_MODES = ['stop', 'skip', 'replace', 'generate'] as const
export type PasteIdMode = (typeof PASTE_ID_MODES)[number]

/**
 * *Numeric types* option: `keep` (as in the text: Int32 when it fits, else Int64; decimals
 * Double; explicit wrappers respected), or every plain integer as Int32 / Int64.
 */
export const PASTE_NUMERIC_MODES = ['keep', 'int32', 'int64'] as const
export type PasteNumericMode = (typeof PASTE_NUMERIC_MODES)[number]

/** Documents written per request (one `insertMany` / `bulkWrite`). */
export const PASTE_BATCH_SIZE = 1000

/** Above this many documents the dialog suggests the Import wizard. */
export const PASTE_SUGGEST_IMPORT_ABOVE = 10_000

/** One batch of pasted documents. */
export interface PasteDocumentsRequest extends CollectionRef {
  /** Canonical EJSON array of 1 to MAX_DOCUMENTS_PER_REQUEST documents. */
  documents: EjsonPayload
  idMode: PasteIdMode
  /**
   * The collection name as typed by the user. Required (and must equal `collection`) with
   * `idMode: 'replace'` when the connection has *Typed confirmation* on.
   */
  confirmName?: string
}

/** A document of the batch that was not written. */
export interface PasteFailure {
  /** Index in the request's `documents`. */
  index: number
  /** i18n key of the `errors` namespace. */
  errorCode: string
  /** Server message, shown as it is. */
  errorMessage: string
  /** Duplicate key index and value, or validation `errInfo`, when the server gave them. */
  errorDetails?: WriteErrorDetails
}

export interface PasteDocumentsResponse {
  inserted: number
  replaced: number
  /** Documents whose `_id` already existed (`skip`). */
  skipped: number
  failed: PasteFailure[]
  /** `stop` mode hit an error: the documents after it were not written. */
  stopped: boolean
}
