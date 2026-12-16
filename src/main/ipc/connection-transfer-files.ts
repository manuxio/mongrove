import { readFile, stat, writeFile } from 'node:fs/promises'
import { BrowserWindow, dialog, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import type { ExportFormat } from '@shared/types/connection-transfer'
import type { TransferFileAccess } from './connection-transfer'

/** Filter names are the extension lists themselves, so they need no translation. */
const IMPORT_FILTERS = [
  { name: '*.json, *.txt, *.uri', extensions: ['json', 'txt', 'uri'] },
  { name: '*.*', extensions: ['*'] }
]

/** Native dialogs and file access of the desktop app (features/connection-import-export.md). */
export const electronTransferFiles: TransferFileAccess = {
  async chooseImportFile() {
    const options: OpenDialogOptions = {
      properties: ['openFile', 'dontAddToRecent'],
      filters: IMPORT_FILTERS
    }
    const win = BrowserWindow.getFocusedWindow()
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
  async chooseExportFile(suggestedName: string, format: ExportFormat) {
    const extension = format === 'mongrove' ? 'json' : 'txt'
    const options: SaveDialogOptions = {
      defaultPath: suggestedName,
      filters: [{ name: `*.${extension}`, extensions: [extension] }],
      properties: ['showOverwriteConfirmation', 'dontAddToRecent']
    }
    const win = BrowserWindow.getFocusedWindow()
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    return result.canceled || !result.filePath ? null : result.filePath
  },
  async size(path) {
    return (await stat(path)).size
  },
  readText: (path) => readFile(path, 'utf8'),
  writeText: (path, content, privateFile) =>
    writeFile(path, content, privateFile ? { encoding: 'utf8', mode: 0o600 } : 'utf8')
}
