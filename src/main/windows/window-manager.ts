import { join } from 'node:path'
import { BrowserWindow, Menu, dialog, nativeTheme, screen, shell } from 'electron'
import type { EventChannel, EventPayload } from '@shared/ipc-contract'
import type { TabSnapshot, WindowBounds, WindowSession } from '@shared/types/session'
import type { Settings } from '@shared/types/settings'
import type { AppMenuPopupRequest, TitleBarColorsRequest } from '@shared/types/window-chrome'
import { mainT } from '../i18n'
import type { SessionService } from '../services/session/session-service'
import { tabIdOf } from '../services/session/session-validation'
import {
  boundsAtCursor,
  cascadeFrom,
  centerIn,
  DEFAULT_WINDOW_SIZE,
  fitSize,
  MIN_WINDOW_SIZE,
  restoredBounds,
  type Rect
} from './bounds'
import { titleBarOverlay, titleBarWindowOptions, usesTitleBarOverlay } from './title-bar'
import { keepClosedWindowInSession, shouldRestoreSavedWindows } from './window-rules'

export interface WindowManagerOptions {
  /** Absolute path of the built preload script. */
  preloadPath: string
  /** Directory of the built renderer (contains index.html). */
  rendererDir: string
  /** Dev server URL, only in development. */
  devServerUrl?: string | undefined
  sessions: SessionService
  /**
   * The saved appearance, so a new window's title bar starts in the theme's colours and the
   * TopBar's height (features/frameless-window.md) before the renderer reports them.
   */
  appearance?: () => Pick<Settings, 'theme' | 'uiScale'>
}

export interface OpenWindowOptions {
  /** Tabs the window starts with (a tab dragged out of another window). */
  tabs?: TabSnapshot[]
  /** Where a tab was dropped: the new window's tab strip goes under this point. */
  screenX?: number
  screenY?: number
  /** Saved bounds of a restored window. */
  bounds?: WindowBounds
  /** Saved session of a restored window (takes precedence over `tabs`). */
  session?: WindowSession
}

/**
 * Creates and tracks Mongrove's windows, maps webContents ids to window ids, places new
 * windows on a visible display and keeps each window's bounds in the session service.
 */
export class WindowManager {
  private readonly windows = new Map<number, BrowserWindow>()
  private readonly byWebContents = new Map<number, number>()
  private quitting = false

  constructor(private readonly options: WindowManagerOptions) {}

  get count(): number {
    return this.windows.size
  }

  has(windowId: number): boolean {
    return this.windows.has(windowId)
  }

  windowIdOf(webContentsId: number): number | undefined {
    return this.byWebContents.get(webContentsId)
  }

  /** Call when the app starts quitting: closing windows then keeps them in the session. */
  setQuitting(): void {
    this.quitting = true
  }

  sendTo<E extends EventChannel>(windowId: number, channel: E, payload: EventPayload<E>): void {
    const win = this.windows.get(windowId)
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }

  /**
   * Startup, second instance, macOS activate, File › New window: with no window open the saved
   * windows are restored (a fresh window if there are none); otherwise a new, empty window
   * opens next to the focused one. Returns the window to focus.
   */
  openWindow(): BrowserWindow {
    if (shouldRestoreSavedWindows(this.count)) {
      const saved = this.options.sessions.restore()
      let last: BrowserWindow | undefined
      for (const { bounds, session } of saved) last = this.open({ bounds, session })
      if (last) return last
    }
    return this.open({})
  }

  /** Recolours a window's caption-button overlay (Windows and Linux only). */
  setTitleBarColors(windowId: number, colors: TitleBarColorsRequest): void {
    const win = this.windows.get(windowId)
    if (!win || win.isDestroyed() || !usesTitleBarOverlay(process.platform)) return
    win.setTitleBarOverlay(titleBarOverlay(colors, win.webContents.getZoomFactor()))
  }

  /** Pops up the application menu under the TopBar's menu button (point in CSS pixels). */
  showAppMenu(windowId: number, point: AppMenuPopupRequest): void {
    const win = this.windows.get(windowId)
    const menu = Menu.getApplicationMenu()
    if (!win || win.isDestroyed() || !menu) return
    const zoom = win.webContents.getZoomFactor()
    menu.popup({ window: win, x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) })
  }

  /** Opens one window. */
  open(request: OpenWindowOptions): BrowserWindow {
    const rect = this.placementFor(request)
    const session =
      request.session ??
      (request.tabs
        ? { tabs: request.tabs, activeTabId: tabIdOf(request.tabs[0]), connectionIds: [] }
        : null)

    const win = new BrowserWindow({
      ...rect,
      minWidth: MIN_WINDOW_SIZE.width,
      minHeight: MIN_WINDOW_SIZE.height,
      show: false,
      // The TopBar is the title bar: the native one is hidden (features/frameless-window.md).
      ...this.titleBarOptions(),
      webPreferences: {
        preload: this.options.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true
      }
    })
    const windowId = win.id
    const webContentsId = win.webContents.id
    this.windows.set(windowId, win)
    this.byWebContents.set(webContentsId, windowId)
    this.options.sessions.track(windowId, { ...rect, maximized: false }, session)

    const maximize = request.bounds?.maximized === true
    win.once('ready-to-show', () => {
      if (maximize) win.maximize()
      win.show()
    })

    const saveBounds = (): void => {
      if (!win.isDestroyed()) this.options.sessions.updateBounds(windowId, currentBounds(win))
    }
    for (const event of ['move', 'resize', 'maximize', 'unmaximize'] as const) {
      win.on(event as 'move', saveBounds)
    }
    // OS shutdown/logoff closes windows without before-quit: keep them all.
    win.on('query-session-end', () => this.setQuitting())
    win.on('session-end', () => this.setQuitting())

    win.on('closed', () => {
      this.windows.delete(windowId)
      this.byWebContents.delete(webContentsId)
      const keep = keepClosedWindowInSession({
        quitting: this.quitting,
        otherOpenWindows: this.windows.size
      })
      if (!keep) this.options.sessions.remove(windowId)
    })

    // Links never open inside the app window.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    // The renderer blocks unloading while a tab has uncommitted changes; Electron shows no
    // prompt of its own, so ask here. Choosing "Close anyway" lets the window close.
    win.webContents.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: [mainT('documents:unsavedChanges.close'), mainT('documents:unsavedChanges.stay')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: mainT('documents:unsavedChanges.title'),
        message: mainT('documents:unsavedChanges.message'),
        detail: mainT('documents:unsavedChanges.detail')
      })
      if (choice === 0) event.preventDefault()
    })

    if (this.options.devServerUrl) {
      void win.loadURL(this.options.devServerUrl)
    } else {
      void win.loadFile(join(this.options.rendererDir, 'index.html'))
    }
    return win
  }

  private titleBarOptions(): ReturnType<typeof titleBarWindowOptions> {
    const appearance = this.options.appearance?.() ?? { theme: 'system', uiScale: 'default' }
    const dark =
      appearance.theme === 'dark' ||
      (appearance.theme === 'system' && nativeTheme.shouldUseDarkColors)
    return titleBarWindowOptions(process.platform, dark ? 'dark' : 'light', appearance.uiScale)
  }

  private placementFor(request: OpenWindowOptions): Rect {
    const primary = screen.getPrimaryDisplay().workArea
    if (request.bounds) {
      const areas = screen.getAllDisplays().map((display) => display.workArea)
      return restoredBounds(request.bounds, areas, primary)
    }
    const reference = this.referenceWindow()
    const referenceBounds = reference ? normalBounds(reference) : undefined
    if (request.screenX !== undefined && request.screenY !== undefined) {
      const cursor = { x: request.screenX, y: request.screenY }
      const area = screen.getDisplayNearestPoint(cursor).workArea
      return boundsAtCursor(cursor, fitSize(referenceBounds ?? DEFAULT_WINDOW_SIZE, area), area)
    }
    if (referenceBounds) {
      return cascadeFrom(referenceBounds, screen.getDisplayMatching(referenceBounds).workArea)
    }
    return centerIn(DEFAULT_WINDOW_SIZE, primary)
  }

  /** The focused window, else the most recently opened one. */
  private referenceWindow(): BrowserWindow | undefined {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && this.windows.has(focused.id)) return focused
    return [...this.windows.values()].filter((win) => !win.isDestroyed()).at(-1)
  }
}

function normalBounds(win: BrowserWindow): Rect {
  return win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds()
}

/** The bounds to save: the normal (restored) bounds, plus whether the window is maximized. */
function currentBounds(win: BrowserWindow): WindowBounds {
  return { ...normalBounds(win), maximized: win.isMaximized() }
}
