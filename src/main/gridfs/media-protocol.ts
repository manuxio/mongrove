/**
 * Desktop GridFS plumbing that needs Electron (features/gridfs.md): the `mongrove-media://`
 * protocol (privileged, streaming, so `<audio>` / `<video>` can seek) and the native dialogs
 * of downloads and uploads.
 */
import { BrowserWindow, dialog, protocol, webContents } from 'electron'
import type { GridFsTransferProgress } from '@shared/types/gridfs'
import { IPC_EVENTS } from '@shared/ipc-contract'
import { mainT } from '../i18n'
import type { GridFsDialogs } from '../ipc/gridfs'
import type { GridFsLinks } from '../services/gridfs/gridfs-links'
import type { GridFsService } from '../services/gridfs/gridfs-service'
import { MEDIA_HOST, handleMediaRequest } from '../services/gridfs/media-request'

export const MEDIA_SCHEME = 'mongrove-media'

/**
 * Registers the scheme's privileges. Must run before the app is ready. `standard` parses
 * the URLs like http, `secure` treats them as a secure context, `stream` lets media
 * elements request byte ranges. No CORS and no CSP bypass: the page CSP lists the scheme in
 * `img-src` and `media-src` only.
 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true } }
  ])
}

export function mediaUrl(token: string): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${token}`
}

/** Serves the scheme from live media links. Call after the app is ready. */
export function installMediaProtocol(links: GridFsLinks, service: GridFsService): void {
  if (protocol.isProtocolHandled(MEDIA_SCHEME)) protocol.unhandle(MEDIA_SCHEME)
  protocol.handle(MEDIA_SCHEME, (request) => handleMediaRequest(request, links, service))
}

/** Sends a transfer progress event to the window that started it. */
export function sendTransferProgress(
  senderId: number | undefined,
  progress: GridFsTransferProgress
): void {
  const contents = senderId === undefined ? undefined : webContents.fromId(senderId)
  if (contents && !contents.isDestroyed()) contents.send(IPC_EVENTS.gridfs.transfer, progress)
}

/** Native dialogs, attached to the focused window. Titles are translated in main. */
export const electronGridFsDialogs: GridFsDialogs = {
  async saveFile(defaultName) {
    const options = { title: mainT('gridfs:dialog.saveTitle'), defaultPath: defaultName }
    const win = BrowserWindow.getFocusedWindow()
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    return result.canceled || !result.filePath ? null : result.filePath
  },
  async chooseFolder() {
    const options = {
      title: mainT('gridfs:dialog.folderTitle'),
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const win = BrowserWindow.getFocusedWindow()
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
  async openFiles() {
    const options = {
      title: mainT('gridfs:dialog.uploadTitle'),
      properties: ['openFile', 'multiSelections', 'dontAddToRecent'] as (
        'openFile' | 'multiSelections' | 'dontAddToRecent'
      )[]
    }
    const win = BrowserWindow.getFocusedWindow()
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  }
}
