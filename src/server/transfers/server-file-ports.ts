/**
 * `FilePorts` of server mode (features/import-export.md): imports read the user's own
 * uploads; exports write a temporary file (a zip when there are several files or zip
 * compression is chosen) that becomes a download of the same user.
 */
import { rm } from 'node:fs/promises'
import {
  IMPORT_EXPORT_ERROR_CODES,
  type ExportTarget,
  type FileRef
} from '@shared/types/import-export'
import { IpcRequestError } from '../../main/ipc/errors'
import type {
  FilePorts,
  InputFile,
  OutputLayout,
  PreparedOutput
} from '../../main/services/import-export/file-ports'
import type { JobOwner } from '../../main/services/import-export/job-manager'
import type { TransferStore } from './transfer-store'

function notSupported(message: string): IpcRequestError {
  return new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.notSupported, message)
}

export class ServerFilePorts implements FilePorts {
  readonly siblingMetadata = false

  constructor(private readonly transfers: TransferStore) {}

  input(ref: FileRef, owner: JobOwner): Promise<InputFile> {
    if (ref.kind !== 'upload') throw notSupported('Local paths are not available in server mode')
    return Promise.resolve(this.transfers.upload(owner, ref.id))
  }

  output(target: ExportTarget, owner: JobOwner, layout: OutputLayout): Promise<PreparedOutput> {
    if (target.kind !== 'download') {
      throw notSupported('Exports are downloaded in server mode')
    }
    const path = this.transfers.outputPath()
    const zip = layout.multiFile || layout.companions || layout.zip
    const fileName = zip ? `${layout.baseName}.zip` : layout.fileName
    let token: string | undefined
    return Promise.resolve({
      plan: zip ? { kind: 'zip', path } : { kind: 'file', path },
      displayName: fileName,
      complete: async () => {
        const download = await this.transfers.registerDownload(owner, path, fileName)
        token = download.token
        return download
      },
      discard: () => rm(path, { force: true }).catch(() => undefined),
      cleanup: async () => {
        if (token) await this.transfers.removeDownload(token)
        else await rm(path, { force: true }).catch(() => undefined)
      }
    })
  }

  async inputDone(ref: FileRef, owner: JobOwner): Promise<void> {
    if (ref.kind === 'upload') await this.transfers.removeUpload(owner, ref.id)
  }
}
