/**
 * Where import files come from and where exports go. The desktop app reads and writes the
 * paths chosen in native dialogs (`PathGrants`); server mode reads uploads and writes
 * temporary files offered as downloads (`src/server/transfers/`).
 */
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  IMPORT_EXPORT_ERROR_CODES,
  type ExportTarget,
  type FileRef,
  type JobDownload
} from '@shared/types/import-export'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { JobOwner } from './job-manager'
import type { PathGrants } from './path-grants'

export interface InputFile {
  path: string
  /** Name shown to the user (base name or the uploaded name). */
  name: string
  size: number
}

/** How an export writes its files. */
export type OutputPlan =
  /** One data file at `path` (plus a metadata file next to it for BSON). */
  | { kind: 'file'; path: string }
  /** `<path>/<database>/<collection>.<ext>` */
  | { kind: 'folder'; path: string }
  /**
   * One zip file with the folder layout (several collections), or with the file(s) of one
   * collection at its root (zip compression); gzip is not applied inside.
   */
  | { kind: 'zip'; path: string }

export interface PreparedOutput {
  plan: OutputPlan
  /** Shown in the jobs list. */
  displayName: string
  /** After a successful export: server mode returns the download. */
  complete?(size: number): Promise<JobDownload | undefined>
  /** After a failed or cancelled export (files already removed by the exporter). */
  discard?(): Promise<void>
  /** When the job leaves the jobs list. */
  cleanup?(): Promise<void>
}

export interface OutputLayout {
  /** More than one namespace: one file per namespace in a folder or zip. */
  multiFile: boolean
  /** One namespace with a companion file (BSON metadata). */
  companions: boolean
  /** Zip compression: the file(s) go in a zip archive. */
  zip: boolean
  /** Name of a single file (`orders.json.gz`). */
  fileName: string
  /** Base name of a zip (`orders` → `orders.zip`). */
  baseName: string
}

export interface FilePorts {
  /** The file to read for a `FileRef`, after the checks of the runtime. */
  input(ref: FileRef, owner: JobOwner): Promise<InputFile>
  /** Desktop: `<name>.metadata.json` next to a chosen `.bson` file may be read. */
  readonly siblingMetadata: boolean
  /** Prepares the output of an export. */
  output(target: ExportTarget, owner: JobOwner, layout: OutputLayout): Promise<PreparedOutput>
  /** An import finished with this file (server mode deletes the upload). */
  inputDone?(ref: FileRef, owner: JobOwner): Promise<void>
}

function notAllowed(): IpcRequestError {
  return new IpcRequestError(
    IMPORT_EXPORT_ERROR_CODES.pathNotAllowed,
    'The path was not chosen in a dialog'
  )
}

function notSupported(message: string): IpcRequestError {
  return new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.notSupported, message)
}

/** Desktop: dialog-chosen paths only. */
export class DesktopFilePorts implements FilePorts {
  readonly siblingMetadata = true

  constructor(private readonly grants: PathGrants) {}

  async input(ref: FileRef): Promise<InputFile> {
    if (ref.kind !== 'path') throw notSupported('Uploads exist only in server mode')
    if (!this.grants.allows(ref.path, 'read')) throw notAllowed()
    let size: number
    try {
      const info = await stat(ref.path)
      if (!info.isFile()) throw new Error('Not a file')
      size = info.size
    } catch {
      throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.fileUnreadable, 'Cannot read the file')
    }
    return { path: ref.path, name: basename(ref.path), size }
  }

  output(target: ExportTarget, _owner: JobOwner, layout: OutputLayout): Promise<PreparedOutput> {
    switch (target.kind) {
      case 'file':
        if (layout.multiFile)
          throw invalidRequest('Several collections need a folder or a zip file')
        if (!this.grants.allows(target.path, 'write')) throw notAllowed()
        return Promise.resolve({
          plan: layout.zip ? { kind: 'zip', path: target.path } : target,
          displayName: basename(target.path)
        })
      case 'zip':
        if (!this.grants.allows(target.path, 'write')) throw notAllowed()
        return Promise.resolve({ plan: target, displayName: basename(target.path) })
      case 'folder':
        if (!this.grants.allows(target.path, 'folder')) throw notAllowed()
        return Promise.resolve({ plan: target, displayName: basename(target.path) })
      case 'download':
        throw notSupported('Downloads exist only in server mode')
    }
  }
}
