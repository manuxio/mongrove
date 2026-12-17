/**
 * App-wide web security of the desktop app (ARCHITECTURE.md, "Electron security").
 *
 * - Permissions (camera, microphone, notifications, geolocation, HID, serial…) are refused by
 *   default, in every session. The only ones granted are the clipboard ones the app uses
 *   (copy, and "Paste documents" from a menu), and only to the app's own pages.
 * - No web contents may open windows or attach `<webview>`s; the app windows replace the
 *   window-open handler with their own (links go to the system browser, see WindowManager).
 */
import { app, session, type Session, type WebContents } from 'electron'
import { allowPermission } from './web-permissions'

function hardenSession(target: Session, devServerUrl?: string): void {
  target.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(allowPermission(permission, details.requestingUrl, devServerUrl))
  })
  target.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowPermission(permission, requestingOrigin, devServerUrl)
  )
  target.setDevicePermissionHandler(() => false)
}

function hardenWebContents(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

/** Call once, before the first window opens. */
export function installWebSecurity(devServerUrl?: string): void {
  hardenSession(session.defaultSession, devServerUrl)
  app.on('session-created', (created) => hardenSession(created, devServerUrl))
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents))
}
