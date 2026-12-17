/**
 * Pending inline changes of a query tab (features/document-editing.md, *Inline editing*):
 * edited documents waiting for *Commit*, keyed by their `_id`. Pure reducers, so they are
 * unit-tested directly; the Zustand store in `store.ts` keeps one state per tab.
 *
 * Documents are decoded BSON values. `equals` defaults to `sameValue` (same BSON types and
 * values, field order significant); tests may pass their own.
 */
import { sameValue } from '@shared/documents/diff'
import { toIpc } from '@shared/bson-serialize'
import type { ReplaceResult } from '@shared/types/documents'
import type { WriteErrorDetails } from '@shared/types/write-errors'

export type DocumentRecord = Record<string, unknown>

/** Error of a document whose commit failed: an i18n key and, maybe, the server message. */
export interface PendingError {
  code: string
  message?: string
  /** Duplicate key index and value, or failed validation rules. */
  details?: WriteErrorDetails
}

export interface PendingDocument {
  key: string
  /** The document as read from the server (the guard of the replace). */
  original: DocumentRecord
  /** The document with the pending changes. */
  edited: DocumentRecord
  error: PendingError | null
}

export interface PendingState {
  /** Pending documents in the order they were first edited. */
  documents: readonly PendingDocument[]
}

export const EMPTY_PENDING: PendingState = { documents: [] }

export type Equals = (a: unknown, b: unknown) => boolean

/**
 * Key of a document: its `_id` as canonical EJSON text (so ObjectId("a") and "a" differ),
 * or `#<index>` for a document without `_id` (cannot be replaced, but keeps markers apart).
 */
export function documentKey(document: unknown, fallbackIndex: number): string {
  if (document !== null && typeof document === 'object' && '_id' in document) {
    return JSON.stringify(toIpc((document as DocumentRecord)['_id']))
  }
  return `#${fallbackIndex}`
}

export function findPending(state: PendingState, key: string): PendingDocument | undefined {
  return state.documents.find((d) => d.key === key)
}

/** Number of documents with pending changes. */
export function pendingCount(state: PendingState): number {
  return state.documents.length
}

/**
 * Applies an edit to a document (to its pending version when it already has one). The
 * document leaves the pending list when the edit brings it back to its original.
 */
export function editDocument(
  state: PendingState,
  key: string,
  original: DocumentRecord,
  update: (document: DocumentRecord) => DocumentRecord,
  equals: Equals = sameValue
): PendingState {
  const existing = findPending(state, key)
  const base = existing ?? { key, original, edited: original, error: null }
  const edited = update(base.edited)
  if (edited === base.edited) return state
  if (equals(edited, base.original)) return removePending(state, [key])
  const next: PendingDocument = { ...base, edited, error: null }
  return {
    documents: existing
      ? state.documents.map((d) => (d.key === key ? next : d))
      : [...state.documents, next]
  }
}

/** Drops the pending changes of some documents (saved, deleted, replaced in the editor). */
export function removePending(state: PendingState, keys: readonly string[]): PendingState {
  if (!keys.some((key) => findPending(state, key))) return state
  const drop = new Set(keys)
  return { documents: state.documents.filter((d) => !drop.has(d.key)) }
}

/** Error code (i18n key) of a replace outcome that did not write. */
export function outcomeError(result: ReplaceResult): PendingError | null {
  switch (result.outcome) {
    case 'replaced':
    case 'unchanged':
      return null
    case 'conflict':
      return { code: 'documents:pending.conflict' }
    case 'notFound':
      return { code: 'documents:pending.notFound' }
    case 'error':
      return {
        code: result.errorCode ?? 'errors:documents.writeFailed',
        ...(result.errorMessage ? { message: result.errorMessage } : {}),
        ...(result.errorDetails ? { details: result.errorDetails } : {})
      }
  }
}

export interface CommitSummary {
  saved: number
  failed: number
}

/**
 * Applies the results of a commit of `keys` (in request order): written (or unchanged)
 * documents leave the list, the others stay with their error.
 */
export function applyCommitResults(
  state: PendingState,
  keys: readonly string[],
  results: readonly ReplaceResult[]
): { state: PendingState; summary: CommitSummary } {
  const errors = new Map<string, PendingError>()
  const done = new Set<string>()
  for (const result of results) {
    const key = keys[result.index]
    if (key === undefined) continue
    const error = outcomeError(result)
    if (error) errors.set(key, error)
    else done.add(key)
  }
  const documents = state.documents
    .filter((d) => !done.has(d.key))
    .map((d) => {
      const error = errors.get(d.key)
      return error ? { ...d, error } : d
    })
  return {
    state: { documents },
    summary: { saved: done.size, failed: errors.size }
  }
}

/** Marks every given document as failed with the same error (the request itself failed). */
export function failAll(
  state: PendingState,
  keys: readonly string[],
  error: PendingError
): PendingState {
  const failed = new Set(keys)
  return {
    documents: state.documents.map((d) => (failed.has(d.key) ? { ...d, error } : d))
  }
}

/** Path text used to compare row paths with change paths. */
function pathKey(path: readonly string[]): string {
  return path.join('\u001f')
}

/**
 * Set of changed paths for the markers: every changed path and all its ancestors (so a
 * collapsed sub-document with a changed field is marked too). The root is `''`.
 */
export function markedPaths(changes: readonly { path: readonly string[] }[]): ReadonlySet<string> {
  const marked = new Set<string>()
  for (const change of changes) {
    for (let length = 0; length <= change.path.length; length += 1) {
      marked.add(pathKey(change.path.slice(0, length)))
    }
  }
  return marked
}

export function isMarked(
  marked: ReadonlySet<string> | undefined,
  path: readonly string[]
): boolean {
  return marked?.has(pathKey(path)) ?? false
}
