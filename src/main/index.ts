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
import { BRIDGE_KEY_ENV, bridgeKeyPath, mcpPipePath } from './services/mcp/desktop/pipe-server'
import { openSplash } from './windows/splash'
import { installWebSecurity } from './windows/web-security'
import type { WindowManager } from './windows/window-manager'

/** Added by the MCP stdio launcher (main/mcp-bridge.ts) when it starts Mongrove. */
const MCP_BACKGROUND_FLAG = '--mcp-background'

/** Starts Mongrove in the process that holds the single-instance lock. */
function start(): void {
  let windowManager: WindowManager | undefined

  // GridFS media playback (features/gridfs.md): the scheme's privileges must be registered
  // before the app is ready; it is served once the services exist.
  registerMediaScheme()

  // Starting Mongrove again opens a new window here instead of a second process (§22).
  // Before setup completes the first window is about to open anyway.
  app.on('second-instance', (_event, argv) => {
    // The stdio launcher only makes sure Mongrove runs: no new window for it.
    if (argv.includes(MCP_BACKGROUND_FLAG)) return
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
    // Permissions refused by default, no new windows or webviews (before any window opens).
    installWebSecurity(app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'])
    // Started by the MCP stdio launcher: no splash, and the first window stays minimised.
    const background = process.argv.includes(MCP_BACKGROUND_FLAG)
    // Shown while the services load; closed when the first window appears.
    const splash = background ? null : openSplash(app.getPath('userData'))
    const devServerUrl = process.env['ELECTRON_RENDERER_URL']
    const services = await setupMainProcess({
      userDataDir: app.getPath('userData'),
      rendererDir: join(__dirname, '../renderer'),
      preloadPath: join(__dirname, '../preload/index.cjs'),
      devServerUrl: !app.isPackaged ? devServerUrl : undefined,
      mcpStdioCommand
    })
    const { settingsService, connections, sessionService, shellService, mcpService, jobs } =
      services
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
      // Running imports / exports stop (an export removes its partial file).
      void jobs
        .closeAll()
        .catch(() => undefined)
        .then(() => sessionService.flush())
        .catch(() => undefined)
        // MCP sessions end before the MongoDB clients they use.
        .then(() => mcpService.stop().catch(() => undefined))
        .then(() => connections.manager.closeAll())
        .finally(() => app.quit())
    })

    // Restores the saved windows, or opens a fresh one.
    const first = windows.openWindow()
    if (splash) splash.closeWhenShown(first)
    else first.once('show', () => first.minimize())
    app.on('activate', () => {
      if (windows.count === 0) windows.openWindow()
    })
  })
}

/**
 * The command MCP clients run for stdio: this executable in Node mode with the launcher
 * script (out/main/mcp-bridge.js), the local socket, and the arguments that start Mongrove
 * when it is not running (the app path in development, and a custom user data folder); the
 * environment names the launcher's secret file.
 */
function mcpStdioCommand(): { command: string; args: string[]; env: Record<string, string> } {
  const launch = app.isPackaged ? [] : [app.getAppPath()]
  const userData = app.commandLine.getSwitchValue('user-data-dir')
  if (userData) launch.push(`--user-data-dir=${userData}`)
  const bridge = join(__dirname, 'mcp-bridge.js')
  return {
    command: process.execPath,
    args: [bridge, mcpPipePath(app.getPath('userData')), ...launch],
    // The launcher reads the secret from this file (only the user can read it) and sends it
    // first: other local users cannot use the socket.
    env: { ELECTRON_RUN_AS_NODE: '1', [BRIDGE_KEY_ENV]: bridgeKeyPath(app.getPath('userData')) }
  }
}

if (app.requestSingleInstanceLock()) {
  // Kept in development too, so two dev instances do not fight over the same files.
  start()
} else {
  app.quit()
}
