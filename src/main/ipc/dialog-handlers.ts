/** Electron-free part of the dialog IPC (also used by the server for validation). */
import type { FileFilter } from 'electron'
import { IPC, type FileKind, type OpenFileRequest } from '@shared/ipc-contract'
import type { ExportFormat, SaveFileRequest } from '@shared/types/import-export'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type IpcRegistrar } from './handler'
import { validateSaveFileRequest } from './import-export'

const FILE_KINDS: readonly FileKind[] = ['pem', 'sshKey', 'any', 'data', 'metadata']

export interface DialogIpcDeps {
  /** Shows a native open-file dialog; resolves with the chosen path or null. */
  showOpenDialog: (kind: FileKind) => Promise<string | null>
  /** Native save dialog (export target); absent in tests that do not need it. */
  showSaveDialog?: (request: SaveFileRequest) => Promise<string | null>
  /** Native folder picker (export target). */
  showOpenDirectory?: () => Promise<string | null>
}

export function validateOpenFileRequest(raw: unknown): OpenFileRequest {
  const kind = plainObjectRequest(raw)['kind']
  if (typeof kind !== 'string' || !(FILE_KINDS as readonly string[]).includes(kind)) {
    throw invalidRequest(`kind must be one of ${FILE_KINDS.join(', ')}`)
  }
  return { kind: kind as FileKind }
}

/**
 * File filters per kind. Filter names are the extension lists themselves, so they need no
 * translation. SSH keys often have no extension: no filter.
 */
export function fileFilters(kind: FileKind): FileFilter[] {
  if (kind === 'pem') {
    const extensions = ['pem', 'crt', 'cer', 'key']
    return [
      { name: extensions.map((e) => `*.${e}`).join(', '), extensions },
      { name: '*.*', extensions: ['*'] }
    ]
  }
  if (kind === 'data') {
    const extensions = ['json', 'ndjson', 'jsonl', 'csv', 'tsv', 'txt', 'bson', 'gz', 'zip']
    return [
      { name: extensions.map((e) => `*.${e}`).join(', '), extensions },
      { name: '*.*', extensions: ['*'] }
    ]
  }
  if (kind === 'metadata') {
    return [
      { name: '*.metadata.json, *.gz', extensions: ['json', 'gz'] },
      { name: '*.*', extensions: ['*'] }
    ]
  }
  return []
}

/** Save-dialog filters of an export format (names are the extension lists). */
export function saveFilters(format: ExportFormat | 'zip'): FileFilter[] {
  const base =
    format === 'ndjson' ? ['ndjson', 'jsonl'] : format === 'csv' ? ['csv', 'tsv', 'txt'] : [format]
  // Zip archives and Excel workbooks are never gzipped.
  const extensions = format === 'zip' || format === 'xlsx' ? base : [...base, 'gz']
  return [
    {
      name: extensions.map((e) => `*.${e}`).join(', '),
      extensions
    },
    { name: '*.*', extensions: ['*'] }
  ]
}

export function registerDialogIpc(registrar: IpcRegistrar, deps: DialogIpcDeps): void {
  registrar.handle(
    IPC.dialog.openFile,
    ({ kind }) => deps.showOpenDialog(kind),
    validateOpenFileRequest
  )
  const { showSaveDialog, showOpenDirectory } = deps
  if (showSaveDialog) {
    registrar.handle(
      IPC.dialog.saveFile,
      (request) => showSaveDialog(request),
      validateSaveFileRequest
    )
  }
  if (showOpenDirectory) {
    registrar.handle(IPC.dialog.openDirectory, () => showOpenDirectory(), noRequest)
  }
}
