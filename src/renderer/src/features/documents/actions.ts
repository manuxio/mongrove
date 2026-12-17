/**
 * Document writes of a query tab (features/document-editing.md): insert, guarded replace,
 * delete, inline pending changes and their commit. Values stay decoded BSON values; they
 * are encoded with `toIpc` only at the `window.api` boundary.
 */
import { toIpc } from '@shared/bson-serialize'
import {
  insertAfterPath,
  removeAtPath,
  renameAtPath,
  setAtPath,
  type DocumentPath
} from '@shared/documents/paths'
import type { CollectionRef } from '@shared/types/explorer'
import type { ReplaceOutcome } from '@shared/types/documents'
import { isIpcError } from '@shared/types/ipc'
import type { WriteErrorDetails } from '@shared/types/write-errors'
import {
  applyCommitResults,
  documentKey,
  editDocument,
  failAll,
  removePending,
  type CommitSummary,
  type DocumentRecord
} from './pending-changes'
import { getDocumentsTab, updateDocumentsTab } from './store'

/** A write refused by the server, shaped like an `IpcError` (recognised by `isIpcError`). */
export class DocumentWriteError extends Error {
  override readonly name = 'MongroveIpcError'
  constructor(
    readonly code: string,
    message: string,
    readonly details?: WriteErrorDetails
  ) {
    super(message)
  }
}

export async function insertDocument(
  target: CollectionRef,
  document: DocumentRecord
): Promise<void> {
  await window.api.documents.insert({ ...target, documents: toIpc([document]) })
}

/** Replaces one document guarded by its original; `force` replaces on `_id` only. */
export async function replaceDocument(
  target: CollectionRef,
  original: DocumentRecord,
  edited: DocumentRecord,
  force = false
): Promise<ReplaceOutcome> {
  const response = await window.api.documents.replace({
    ...target,
    replacements: [{ original: toIpc(original), document: toIpc(edited) }],
    ...(force ? { force } : {})
  })
  const result = response.results[0]
  if (!result) return 'error'
  if (result.outcome === 'error') {
    // Thrown as an IPC error so the editor shows it in its footer.
    throw new DocumentWriteError(
      result.errorCode ?? 'errors:documents.writeFailed',
      result.errorMessage ?? '',
      result.errorDetails
    )
  }
  return result.outcome
}

export async function deleteDocuments(
  target: CollectionRef,
  ids: readonly unknown[],
  confirmName?: string
): Promise<number> {
  const response = await window.api.documents.delete({
    ...target,
    ids: toIpc([...ids]),
    ...(confirmName !== undefined ? { confirmName } : {})
  })
  return response.deletedCount
}

// ---------------------------------------------------------------------------------------------
// Pending inline changes

function applyEdit(
  tabId: string,
  target: CollectionRef,
  original: DocumentRecord,
  index: number,
  update: (document: DocumentRecord) => DocumentRecord
): void {
  const key = documentKey(original, index)
  updateDocumentsTab(tabId, (s) => {
    const pending = editDocument(s.pending, key, original, update)
    return pending === s.pending ? s : { ...s, pending, target, lastCommit: null }
  })
}

/** Inline edit of a value (`path` from the document root). */
export function editValue(
  tabId: string,
  target: CollectionRef,
  original: DocumentRecord,
  index: number,
  path: DocumentPath,
  value: unknown
): void {
  applyEdit(tabId, target, original, index, (d) => setAtPath(d, path, value))
}

export function removeField(
  tabId: string,
  target: CollectionRef,
  original: DocumentRecord,
  index: number,
  path: DocumentPath
): void {
  applyEdit(tabId, target, original, index, (d) => removeAtPath(d, path))
}

/** Inline rename of a field; the new key must be valid (see `keyProblem`). */
export function renameField(
  tabId: string,
  target: CollectionRef,
  original: DocumentRecord,
  index: number,
  path: DocumentPath,
  newKey: string
): void {
  applyEdit(tabId, target, original, index, (d) => renameAtPath(d, path, newKey))
}

export function addFieldAfter(
  tabId: string,
  target: CollectionRef,
  original: DocumentRecord,
  index: number,
  path: DocumentPath,
  key: string,
  value: unknown
): void {
  applyEdit(tabId, target, original, index, (d) => insertAfterPath(d, path, key, value))
}

/** Drops the pending changes of some documents. */
export function dropPending(tabId: string, keys: readonly string[]): void {
  updateDocumentsTab(tabId, (s) => {
    const pending = removePending(s.pending, keys)
    if (pending === s.pending) return s
    // No pending document left: the outcome of the last commit is old news.
    return { ...s, pending, lastCommit: pending.documents.length === 0 ? null : s.lastCommit }
  })
}

/**
 * Hides the outcome of the last commit (*1 document saved*): after a while, or when another
 * operation starts. With `only`, it is hidden only if it is still that outcome.
 */
export function clearLastCommit(tabId: string, only?: CommitSummary): void {
  updateDocumentsTab(tabId, (s) =>
    s.lastCommit === null || (only !== undefined && s.lastCommit !== only)
      ? s
      : { ...s, lastCommit: null }
  )
}

export function discardPending(tabId: string): void {
  updateDocumentsTab(tabId, (s) => ({ ...s, pending: { documents: [] }, lastCommit: null }))
}

/**
 * Writes every pending document in one request (each replaced on its own). Written ones
 * leave the list; the others keep their error. Resolves with the summary.
 */
export async function commitPending(tabId: string): Promise<CommitSummary> {
  const { pending, target } = getDocumentsTab(tabId)
  if (pending.documents.length === 0 || !target) return { saved: 0, failed: 0 }
  const keys = pending.documents.map((d) => d.key)
  try {
    const response = await window.api.documents.replace({
      ...target,
      replacements: pending.documents.map((d) => ({
        original: toIpc(d.original),
        document: toIpc(d.edited)
      }))
    })
    let summary: CommitSummary = { saved: 0, failed: 0 }
    updateDocumentsTab(tabId, (s) => {
      const applied = applyCommitResults(s.pending, keys, response.results)
      summary = applied.summary
      return { ...s, pending: applied.state, lastCommit: applied.summary }
    })
    return summary
  } catch (error) {
    const code = isIpcError(error) ? error.code : 'errors:documents.writeFailed'
    const details = isIpcError(error) ? error.details : undefined
    updateDocumentsTab(tabId, (s) => ({
      ...s,
      pending: failAll(s.pending, keys, { code, ...(details ? { details } : {}) }),
      lastCommit: { saved: 0, failed: keys.length }
    }))
    return { saved: 0, failed: keys.length }
  }
}
