/**
 * Where a bulk backup (`bulk:backup`, features/bulk-changes.md) is written. `BulkService`
 * stays free of Electron and of the server: the destination is a port chosen by the wiring.
 * Desktop writes only to a path granted by the native save dialog; server mode writes to the
 * transfers folder and offers the file as a download (src/server/ipc/bulk-backup-target.ts).
 */
import { rm } from 'node:fs/promises'
import {
  BULK_ERROR_CODES,
  type BulkBackupRequest,
  type BulkBackupResponse
} from '@shared/types/bulk'
import { IpcRequestError } from '../../ipc/errors'
import type { PathGrants } from '../import-export/path-grants'

/** One backup file being written. */
export interface BulkBackupTarget {
  /** Absolute path the service writes (created or truncated). */
  path: string
  /** The file is complete: returns where the user finds it (`path` or `download`). */
  finish(bytes: number): Promise<Pick<BulkBackupResponse, 'path' | 'download'>>
  /** The backup failed or was cancelled: removes the partial file. */
  discard(): Promise<void>
}

/** Chooses the destination of a backup; throws `backupDestination` when there is none. */
export type BulkBackupTargetFactory = (request: BulkBackupRequest) => Promise<BulkBackupTarget>

export function backupDestinationError(message: string): IpcRequestError {
  return new IpcRequestError(BULK_ERROR_CODES.backupDestination, message)
}

/** Desktop: the path chosen in `dialog:saveFile` (and only that one). */
export function grantedPathBackupTarget(
  grants: Pick<PathGrants, 'allows'>
): BulkBackupTargetFactory {
  return (request) => {
    const path = request.path
    if (path === undefined || path === '' || !grants.allows(path, 'write')) {
      return Promise.reject(
        backupDestinationError('The backup file was not chosen in the save dialog')
      )
    }
    return Promise.resolve({
      path,
      finish: () => Promise.resolve({ path }),
      discard: () => rm(path, { force: true }).catch(() => undefined)
    })
  }
}
