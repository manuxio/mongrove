/**
 * Server mode file transfers for import / export (features/import-export.md). Uploads and
 * downloads go over plain HTTP on the same origin, authenticated by the session cookie; the
 * WebSocket only carries the resulting ids and tokens.
 */
import { SERVER_HTTP, type TransferUploadResponse } from '@shared/server-protocol'

export interface UploadHandle {
  /** Resolves with the upload id (the `FileRef` of kind `upload`). */
  done: Promise<TransferUploadResponse>
  /** Aborts the upload; `done` rejects. */
  abort(): void
}

/** HTTP status of a failed upload (413: the file is too large). */
export class UploadError extends Error {
  override readonly name = 'UploadError'

  constructor(readonly status: number) {
    super(`Upload failed (${status})`)
  }
}

/**
 * Uploads a file for import. `onProgress` receives the bytes sent and the total. Uses
 * XMLHttpRequest because `fetch` reports no upload progress.
 */
export function uploadImportFile(
  file: Blob & { name: string },
  onProgress?: (sent: number, total: number) => void
): UploadHandle {
  const xhr = new XMLHttpRequest()
  const done = new Promise<TransferUploadResponse>((resolve, reject) => {
    xhr.open('POST', `${SERVER_HTTP.transferUpload}?name=${encodeURIComponent(file.name)}`)
    xhr.responseType = 'json'
    xhr.withCredentials = true
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total)
    }
    xhr.onload = () => {
      const body = xhr.response as Partial<TransferUploadResponse> | null
      if (xhr.status === 200 && body && typeof body.id === 'string') {
        resolve({ id: body.id, size: typeof body.size === 'number' ? body.size : file.size })
      } else {
        reject(new UploadError(xhr.status))
      }
    }
    xhr.onerror = () => reject(new UploadError(0))
    xhr.onabort = () => reject(new UploadError(-1))
    xhr.send(file)
  })
  return { done, abort: () => xhr.abort() }
}

/** URL of an export download (`JobResult.download.token`). */
export function downloadUrl(token: string): string {
  return `${SERVER_HTTP.transferDownloadPrefix}${encodeURIComponent(token)}`
}

/** Starts the browser download of an export. */
export function startDownload(token: string, fileName: string): void {
  const link = document.createElement('a')
  link.href = downloadUrl(token)
  link.download = fileName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
}
