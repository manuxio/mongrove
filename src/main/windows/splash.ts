import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, nativeTheme } from 'electron'
import { SETTINGS_FILE } from '../services/settings/settings-service'
import { SPLASH_BACKGROUND, splashHtml, splashTheme } from './splash-content'

/** The splash stays at least this long, so it does not flash on a fast start. */
const MIN_VISIBLE_MS = 700
/** Closed after this long in any case (a start-up error must not leave it on screen). */
const MAX_VISIBLE_MS = 20_000

const SPLASH_SIZE = { width: 360, height: 300 }

export interface Splash {
  /**
   * Closes the splash once `win` is shown (ready-to-show), and not before the minimum time.
   * Without a window it closes right away (still after the minimum time).
   */
  closeWhenShown(win: BrowserWindow | undefined): void
}

function readSettingsJson(userDataDir: string): string | undefined {
  try {
    return readFileSync(join(userDataDir, SETTINGS_FILE), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Opens the start-up splash: a small frameless window with the vertical logo on the theme's
 * background. Only for the first launch of the process, never for later windows.
 */
export function openSplash(userDataDir: string): Splash {
  const theme = splashTheme(readSettingsJson(userDataDir), nativeTheme.shouldUseDarkColors)
  const openedAt = Date.now()
  const splash = new BrowserWindow({
    ...SPLASH_SIZE,
    center: true,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: SPLASH_BACKGROUND[theme],
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      javascript: false
    }
  })
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  splash.webContents.on('will-navigate', (event) => event.preventDefault())
  splash.once('ready-to-show', () => {
    if (!splash.isDestroyed()) splash.show()
  })
  void splash
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml(theme))}`)
    .catch(() => undefined)

  const close = (): void => {
    clearTimeout(safety)
    if (!splash.isDestroyed()) splash.destroy()
  }
  const safety = setTimeout(close, MAX_VISIBLE_MS)
  const closeAfterMinimum = (): void => {
    setTimeout(close, Math.max(0, openedAt + MIN_VISIBLE_MS - Date.now()))
  }

  return {
    closeWhenShown(win) {
      if (!win || win.isDestroyed() || win.isVisible()) {
        closeAfterMinimum()
        return
      }
      win.once('show', closeAfterMinimum)
      win.once('closed', close)
    }
  }
}
