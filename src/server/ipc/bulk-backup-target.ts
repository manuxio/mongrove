/**
 * Server mode destination of the bulk backups (features/bulk-changes.md): the file is written
 * in the transfers folder under a random name and offered to its user as a download. The
 * requested `path` is ignored (the browser has no file system of the server).
 */
import { rm } from 'node:fs/promises'
import type { BulkBackupTargetFactory } from '../../main/services/bulk/backup-target'
import { uploadDisplayName, type TransferStore } from '../transfers/transfer-store'

/** The download name: the requested one without folders, or `<collection>-backup.json`. */
export function backupFileName(fileName: string | undefined, collection: string): string {
  const requested = fileName?.trim() ?? ''
  return uploadDisplayName(requested === '' ? `${collection}-backup.json` : requested)
}

export function downloadBackupTarget(
  transfers: Pick<TransferStore, 'outputPath' | 'registerDownload'>,
  sub: string
): BulkBackupTargetFactory {
  return (request) => {
    const path = transfers.outputPath()
    const discard = (): Promise<void> => rm(path, { force: true }).catch(() => undefined)
    return Promise.resolve({
      path,
      finish: async () => {
        try {
          const download = await transfers.registerDownload(
            sub,
            path,
            backupFileName(request.fileName, request.collection)
          )
          return { download }
        } catch (error) {
          await discard()
          throw error
        }
      },
      discard
    })
  }
}
