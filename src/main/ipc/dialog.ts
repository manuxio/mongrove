import { BrowserWindow, dialog, type FileFilter, type OpenDialogOptions } from 'electron'
import { IPC, type FileKind, type OpenFileRequest } from '@shared/ipc-contract'
import { invalidRequest } from './errors'
import { plainObjectRequest, type IpcRegistrar } from './handler'

const FILE_KINDS: readonly FileKind[] = ['pem', 'sshKey', 'any']

export interface DialogIpcDeps {
  /** Shows a native open-file dialog; resolves with the chosen path or null. */
  showOpenDialog: (kind: FileKind) => Promise<string | null>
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
  return []
}

export function registerDialogIpc(registrar: IpcRegistrar, deps: DialogIpcDeps): void {
  registrar.handle(
    IPC.dialog.openFile,
    ({ kind }) => deps.showOpenDialog(kind),
    validateOpenFileRequest
  )
}

/** `showOpenDialog` backed by Electron, attached to the focused window when there is one. */
export async function electronShowOpenDialog(kind: FileKind): Promise<string | null> {
  const options: OpenDialogOptions = {
    properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'],
    filters: fileFilters(kind)
  }
  const win = BrowserWindow.getFocusedWindow()
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled) return null
  return result.filePaths[0] ?? null
}
