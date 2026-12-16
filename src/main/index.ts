import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import appIcon from '../../build/icon.png?asset'
import { IPC_EVENTS } from '@shared/ipc-contract'
import { resolveLanguageSetting } from '@shared/i18n/resolve'
import { applyAppMenu, changeMainLanguage, initMainI18n, setMenuActions } from './i18n'
import type { LanguageCode } from '@shared/locales/languages'
import type { Settings } from '@shared/types/settings'
import { setupMainProcess } from './ipc'
import { registerMediaScheme } from './gridfs/media-protocol'
import { openSplash } from './windows/splash'
import type { WindowManager } from './windows/window-manager'

/** Starts Mongrove in the process that holds the single-instance lock. */
function start(): void {
  let windowManager: WindowManager | undefined

  // GridFS media playback (features/gridfs.md): the scheme's privileges must be registered
  // before the app is ready; it is served once the services exist.
  registerMediaScheme()

  // Starting Mongrove again opens a new window here instead of a second process (§22).
  // Before setup completes the first window is about to open anyway.
  app.on('second-instance', () => {
    const win = windowManager?.openWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  // The window icon on Windows and Linux (macOS uses the bundle icon). Packaged Windows builds
  // get it from the executable too; this also covers development.
  if (process.platform !== 'darwin') {
    app.on('browser-window-created', (_event, win) => win.setIcon(appIcon))
  }

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  void app.whenReady().then(async () => {
    // Shown while the services load; closed when the first window appears.
    const splash = openSplash(app.getPath('userData'))
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    const services = await setupMainProcess({
      userDataDir: app.getPath('userData'),
      rendererDir: join(__dirname, '../renderer'),
      preloadPath: join(__dirname, '../preload/index.cjs'),
      devServerUrl: !app.isPackaged ? devServerUrl : undefined
    })
    const { settingsService, connections, sessionService, shellService } = services
    const windows = services.windowManager
    windowManager = windows

    // The same OS locale is reported to the renderer by app:getInfo.
    const languageOf = (setting: Settings): LanguageCode =>
      resolveLanguageSetting(setting.language, app.getSystemLocale())
    initMainI18n(languageOf(settingsService.get()))
    setMenuActions({
      newWindow: () => windows.openWindow().focus(),
      // Settings open in the focused window (or the first one).
      openSettings: () => {
        const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        target?.webContents.send(IPC_EVENTS.app.openSettings, null)
      }
    })
    applyAppMenu()
    settingsService.onChange((settings) => {
      void changeMainLanguage(languageOf(settings))
    })

    // Before quitting: keep every window in the session, write it, and close MongoDB clients
    // and SSH tunnels.
    let quitting = false
    app.on('before-quit', (event) => {
      if (quitting) return
      quitting = true
      windows.setQuitting()
      event.preventDefault()
      // Freeze and write the session first: closing the connections makes the windows drop
      // their tabs, which must not reach the saved session.
      sessionService.freeze()
      // Shell workers are child processes: end them before the connections close.
      shellService.closeAll()
      void sessionService
        .flush()
        .catch(() => undefined)
        .then(() => connections.manager.closeAll())
        .finally(() => app.quit())
    })

    // Restores the saved windows, or opens a fresh one.
    splash.closeWhenShown(windows.openWindow())
    app.on('activate', () => {
      if (windows.count === 0) windows.openWindow()
    })
  })
}

// Kept in development too, so two dev instances do not fight over the same files.
if (app.requestSingleInstanceLock()) {
  start()
} else {
  app.quit()
}
