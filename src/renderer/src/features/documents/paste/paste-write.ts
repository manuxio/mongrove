/**
 * Writes pasted documents in batches of PASTE_BATCH_SIZE (features/paste-documents.md,
 * *Paste: writing*).
 *
 * The renderer drives the loop: one `documents:paste` request per batch, progress after
 * each, cancel between two batches. It works the same over Electron IPC and over the
 * server-mode socket, needs no job registry in main, and the interface never waits on more
 * than one batch.
 */
import { toIpc } from '@shared/bson-serialize'
import type { CollectionRef } from '@shared/types/explorer'
import {
  PASTE_BATCH_SIZE,
  type PasteDocumentsRequest,
  type PasteDocumentsResponse,
  type PasteIdMode
} from '@shared/types/paste'
import { addBatch, emptySummary, finishSummary, type PasteSummary } from './paste-model'

export interface PasteWriteOptions {
  target: CollectionRef
  documents: readonly Record<string, unknown>[]
  idMode: PasteIdMode
  /** Typed collection name (Replace on protected connections). */
  confirmName?: string
  /** Called after every batch with the summary so far. */
  onProgress?: (written: number, summary: PasteSummary) => void
  /** Stops before the next batch. */
  signal?: AbortSignal
  /** The `documents:paste` call (injected in tests). */
  send?: (request: PasteDocumentsRequest) => Promise<PasteDocumentsResponse>
  batchSize?: number
}

/**
 * Sends the batches one after the other. Per-document errors are in the summary; a request
 * that fails as a whole (connection lost, confirmation refused) ends the loop and is the
 * summary's `error`.
 */
export async function writePastedDocuments(options: PasteWriteOptions): Promise<PasteSummary> {
  const { target, documents, idMode, confirmName, onProgress, signal } = options
  const send = options.send ?? ((request) => window.api.documents.paste(request))
  const size = options.batchSize ?? PASTE_BATCH_SIZE
  let summary = emptySummary(documents.length)
  for (let offset = 0; offset < documents.length; offset += size) {
    if (signal?.aborted) return finishSummary(summary, true)
    const batch = documents.slice(offset, offset + size)
    let response: PasteDocumentsResponse
    try {
      response = await send({
        ...target,
        documents: toIpc(batch),
        idMode,
        ...(confirmName === undefined ? {} : { confirmName })
      })
    } catch (error) {
      // Earlier batches are written: report them with the error.
      return { ...finishSummary(summary, false), error }
    }
    summary = addBatch(summary, offset, response)
    onProgress?.(Math.min(offset + size, documents.length), summary)
    if (response.stopped) break
  }
  return finishSummary(summary, false)
}
