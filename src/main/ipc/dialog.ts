import { BrowserWindow, dialog, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import type { FileKind } from '@shared/ipc-contract'
import type { SaveFileRequest } from '@shared/types/import-export'
import type { PathGrants } from '../services/import-export/path-grants'
import { fileFilters, saveFilters } from './dialog-handlers'

export {
  fileFilters,
  registerDialogIpc,
  validateOpenFileRequest,
  type DialogIpcDeps
} from './dialog-handlers'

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

/**
 * The file dialogs of import / export (features/import-export.md): every chosen path is
 * granted, so that main reads or writes only what the user picked.
 */
export function electronFileDialogs(grants: PathGrants): {
  showOpenDialog: (kind: FileKind) => Promise<string | null>
  showSaveDialog: (request: SaveFileRequest) => Promise<string | null>
  showOpenDirectory: () => Promise<string | null>
} {
  return {
    async showOpenDialog(kind) {
      const path = await electronShowOpenDialog(kind)
      if (path !== null && (kind === 'data' || kind === 'metadata')) grants.grant(path, 'read')
      return path
    },
    async showSaveDialog(request) {
      const options: SaveDialogOptions = {
        defaultPath: request.defaultName,
        filters: saveFilters(request.format),
        properties: ['showOverwriteConfirmation', 'dontAddToRecent']
      }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return null
      grants.grant(result.filePath, 'write')
      return result.filePath
    },
    async showOpenDirectory() {
      const options: OpenDialogOptions = {
        properties: ['openDirectory', 'createDirectory', 'dontAddToRecent']
      }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      const path = result.canceled ? undefined : result.filePaths[0]
      if (!path) return null
      grants.grant(path, 'folder')
      return path
    }
  }
}
