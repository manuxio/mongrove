/**
 * Downloads and uploads of a GridFS tab (features/gridfs.md):
 * - desktop: main streams between MongoDB and disk through native dialogs and reports
 *   progress (`gridfs:transfer` events); Cancel stops it;
 * - server mode: the browser downloads through download links, and uploads each file with
 *   a POST to a one-time upload link (XMLHttpRequest, for upload progress and abort).
 * One transfer at a time per tab; its progress lives here, so it survives tab switches.
 */
import { create } from 'zustand'
import type { EjsonPayload } from '@shared/bson-serialize'
import { GRIDFS_ERROR_CODES, type BucketRef, type GridFsTransferResult } from '@shared/types/gridfs'
import type { IpcError } from '@shared/types/ipc'
import { randomId } from '@renderer/lib/random-id'
import { isServerMode } from '@renderer/platform/mode'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'

export interface TransferProgress {
  fileIndex: number
  fileCount: number
  filename: string
  bytes: number
  totalBytes: number
}

export interface TransferState {
  kind: 'download' | 'upload'
  progress: TransferProgress | null
  cancel: () => void
}

/** The end of a transfer, shown under the toolbar until dismissed. */
export type TransferOutcome =
  | { kind: 'download' | 'upload'; result: GridFsTransferResult }
  | { kind: 'download' | 'upload'; error: ErrorInfo }

interface TransfersStore {
  running: Record<string, TransferState>
  outcomes: Record<string, TransferOutcome>
}

export const useTransfersStore = create<TransfersStore>()(() => ({ running: {}, outcomes: {} }))

function setRunning(tabId: string, state: TransferState | null): void {
  useTransfersStore.setState((store) => {
    const running = { ...store.running }
    if (state) running[tabId] = state
    else delete running[tabId]
    return { running }
  })
}

function setProgress(tabId: string, progress: TransferProgress): void {
  useTransfersStore.setState((store) => {
    const current = store.running[tabId]
    return current ? { running: { ...store.running, [tabId]: { ...current, progress } } } : store
  })
}

function setOutcome(tabId: string, outcome: TransferOutcome | null): void {
  useTransfersStore.setState((store) => {
    const outcomes = { ...store.outcomes }
    if (outcome) outcomes[tabId] = outcome
    else delete outcomes[tabId]
    return { outcomes }
  })
}

export function dismissOutcome(tabId: string): void {
  setOutcome(tabId, null)
}

/** Forgets a closed tab's transfer state (a running transfer is cancelled). */
export function removeTabTransfers(tabId: string): void {
  useTransfersStore.getState().running[tabId]?.cancel()
  setRunning(tabId, null)
  setOutcome(tabId, null)
}

/** Runs `work` as the tab's transfer, recording its outcome. */
async function track(
  tabId: string,
  kind: 'download' | 'upload',
  cancel: () => void,
  work: () => Promise<GridFsTransferResult>
): Promise<GridFsTransferResult | null> {
  if (useTransfersStore.getState().running[tabId]) return null
  setOutcome(tabId, null)
  setRunning(tabId, { kind, progress: null, cancel })
  try {
    const result = await work()
    if (result.status !== 'dismissed') setOutcome(tabId, { kind, result })
    return result
  } catch (error) {
    setOutcome(tabId, { kind, error: toErrorInfo(error) })
    return null
  } finally {
    setRunning(tabId, null)
  }
}

/** Desktop: progress events of one transfer id, while `work` runs. */
async function withProgress<T>(
  tabId: string,
  transferId: string,
  work: () => Promise<T>
): Promise<T> {
  const unsubscribe = window.api.gridfs.onTransfer((progress) => {
    if (progress.transferId === transferId) setProgress(tabId, progress)
  })
  try {
    return await work()
  } finally {
    unsubscribe()
  }
}

/** Downloads files: native dialogs (desktop) or browser downloads (server mode). */
export function downloadFiles(
  tabId: string,
  ref: BucketRef,
  files: readonly { id: EjsonPayload; filename: string }[]
): Promise<GridFsTransferResult | null> {
  if (files.length === 0) return Promise.resolve(null)
  if (isServerMode()) {
    return track(
      tabId,
      'download',
      () => undefined,
      () => browserDownloads(ref, files)
    )
  }
  const transferId = randomId()
  return track(
    tabId,
    'download',
    () => void window.api.gridfs.cancelTransfer(transferId).catch(() => undefined),
    () =>
      withProgress(tabId, transferId, () =>
        window.api.gridfs.download({ ...ref, transferId, fileIds: files.map((f) => f.id) })
      )
  )
}

/** Server mode: one browser download per file, through a download link. */
async function browserDownloads(
  ref: BucketRef,
  files: readonly { id: EjsonPayload; filename: string }[]
): Promise<GridFsTransferResult> {
  for (const file of files) {
    const { url } = await window.api.gridfs.createLink({
      ...ref,
      fileId: file.id,
      purpose: 'download'
    })
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.filename
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    // Browsers may drop downloads started in the same instant.
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  // The browser shows the bytes; the count is what was started.
  return { status: 'done', files: files.length, bytes: 0 }
}

/** Desktop: native open dialog, then streamed uploads with progress. */
export function uploadWithDialog(
  tabId: string,
  ref: BucketRef
): Promise<GridFsTransferResult | null> {
  const transferId = randomId()
  return track(
    tabId,
    'upload',
    () => void window.api.gridfs.cancelTransfer(transferId).catch(() => undefined),
    () => withProgress(tabId, transferId, () => window.api.gridfs.upload({ ...ref, transferId }))
  )
}

/** Server mode: uploads files chosen in the browser's picker, one POST each. */
export function uploadBrowserFiles(
  tabId: string,
  ref: BucketRef,
  files: readonly File[]
): Promise<GridFsTransferResult | null> {
  if (files.length === 0) return Promise.resolve(null)
  const abort = new AbortController()
  return track(
    tabId,
    'upload',
    () => abort.abort(),
    async () => {
      let done = 0
      let bytes = 0
      for (const [fileIndex, file] of files.entries()) {
        if (abort.signal.aborted) break
        const report = (sent: number): void =>
          setProgress(tabId, {
            fileIndex,
            fileCount: files.length,
            filename: file.name,
            bytes: sent,
            totalBytes: file.size
          })
        report(0)
        const link = await window.api.gridfs.createUploadLink({
          ...ref,
          filename: file.name,
          contentType: file.type,
          size: file.size
        })
        const sent = await postFile(link.url, file, abort.signal, report)
        if (sent === null) break
        done += 1
        bytes += sent
      }
      return { status: abort.signal.aborted ? 'cancelled' : 'done', files: done, bytes }
    }
  )
}

/** An Error with a code, recognised like the errors `window.api` rejects with. */
function uploadError(code: string, message: string): Error & IpcError {
  const error = new Error(message) as Error & IpcError
  error.name = 'MongroveIpcError'
  error.code = code
  return error
}

/** POSTs a file; resolves its size, or null when aborted. */
function postFile(
  url: string,
  file: File,
  signal: AbortSignal,
  onProgress: (bytes: number) => void
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const onAbort = (): void => xhr.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    xhr.open('POST', url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (event) => onProgress(event.loaded)
    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort)
      if (xhr.status === 201) {
        onProgress(file.size)
        resolve(file.size)
      } else if (xhr.status === 413) {
        reject(uploadError(GRIDFS_ERROR_CODES.tooLarge, 'The file is too large'))
      } else {
        reject(uploadError(GRIDFS_ERROR_CODES.uploadFailed, `HTTP ${xhr.status}`))
      }
    }
    xhr.onabort = () => {
      signal.removeEventListener('abort', onAbort)
      resolve(null)
    }
    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort)
      reject(uploadError(GRIDFS_ERROR_CODES.uploadFailed, 'Network error'))
    }
    xhr.send(file)
  })
}
