import type { FileKind } from '@shared/ipc-contract'
import { UPLOAD_REF_PREFIX, type UploadKind } from '@shared/types/auth'

/** Largest file an admin can upload (features/server-mode.md): 1 MiB. */
export const MAX_UPLOAD_BYTES = 1024 * 1024

export function isUploadRef(value: string | undefined): boolean {
  return value?.startsWith(UPLOAD_REF_PREFIX) === true
}

export function uploadKindFor(kind: FileKind): UploadKind {
  return kind === 'sshKey' ? 'sshKey' : 'pem'
}

/** The base64 part of a `data:` URL, as produced by `FileReader.readAsDataURL`. */
export function dataUrlBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  return comma === -1 ? '' : dataUrl.slice(comma + 1)
}

/** Reads a picked file as base64. */
export function readFileBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? dataUrlBase64(reader.result) : '')
    }
    reader.onerror = () => reject(reader.error ?? new Error('Unreadable file'))
    reader.readAsDataURL(file)
  })
}
