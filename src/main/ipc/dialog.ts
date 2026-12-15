import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron'
import type { FileKind } from '@shared/ipc-contract'
import { fileFilters } from './dialog-handlers'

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
