import { IPC, IPC_EVENTS, type EventChannel, type EventPayload } from '@shared/ipc-contract'
import type { OpenWindowRequest, TabMovedRequest } from '@shared/types/session'
import type { AppMenuPopupRequest, TitleBarColorsRequest } from '@shared/types/window-chrome'
import {
  MAX_COORDINATE,
  MAX_ID_LENGTH,
  sanitizeTabSnapshots
} from '../services/session/session-validation'
import {
  MAX_TITLE_BAR_HEIGHT,
  MIN_TITLE_BAR_HEIGHT,
  parseTitleBarColor
} from '../windows/title-bar'
import { invalidRequest } from './errors'
import { noRequest, plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

/** A renderer cannot open more windows than this. */
export const MAX_OPEN_WINDOWS = 50

/** What the windows IPC needs from the window manager (Electron-free, faked in tests). */
export interface WindowRegistry {
  /** Number of open windows. */
  readonly count: number
  /** The window that owns a webContents, if it is one of ours. */
  windowIdOf(webContentsId: number): number | undefined
  has(windowId: number): boolean
  open(request: OpenWindowRequest): void
  /** Sends an event to one window only. */
  sendTo<E extends EventChannel>(windowId: number, channel: E, payload: EventPayload<E>): void
  /** Recolours the window's caption-button overlay (no-op where there is none). */
  setTitleBarColors(windowId: number, colors: TitleBarColorsRequest): void
  /** Pops up the application menu in the window, at a point of its content (CSS pixels). */
  showAppMenu(windowId: number, point: AppMenuPopupRequest): void
}

/** The id of the window that sent the request; rejects senders that are not our windows. */
export function senderWindowId(event: InvokeEventLike, registry: WindowRegistry): number {
  const webContentsId = event.sender?.id
  const windowId = webContentsId === undefined ? undefined : registry.windowIdOf(webContentsId)
  if (windowId === undefined) throw invalidRequest('Unknown window')
  return windowId
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
}

export function validateOpenWindowRequest(raw: unknown): OpenWindowRequest {
  const request = raw === undefined || raw === null ? {} : plainObjectRequest(raw)
  const result: OpenWindowRequest = {}
  if (request['tabs'] !== undefined) {
    const tabs = sanitizeTabSnapshots(request['tabs'])
    if (tabs === null) throw invalidRequest('tabs must be a valid list of tab snapshots')
    result.tabs = tabs
  }
  const { screenX, screenY } = request
  if (screenX !== undefined || screenY !== undefined) {
    if (!isCoordinate(screenX) || !isCoordinate(screenY)) {
      throw invalidRequest('screenX and screenY must be finite numbers, both or neither')
    }
    result.screenX = Math.round(screenX)
    result.screenY = Math.round(screenY)
  }
  return result
}

export function validateTabMovedRequest(raw: unknown): TabMovedRequest {
  const request = plainObjectRequest(raw)
  const { sourceWindowId, tabId } = request
  if (typeof sourceWindowId !== 'number' || !Number.isSafeInteger(sourceWindowId)) {
    throw invalidRequest('sourceWindowId must be an integer')
  }
  if (typeof tabId !== 'string' || tabId.length === 0 || tabId.length > MAX_ID_LENGTH) {
    throw invalidRequest('tabId must be a non-empty string')
  }
  return { sourceWindowId, tabId }
}

export function validateTitleBarColorsRequest(raw: unknown): TitleBarColorsRequest {
  const request = plainObjectRequest(raw)
  const color = parseTitleBarColor(request['color'])
  const symbolColor = parseTitleBarColor(request['symbolColor'])
  if (color === null || symbolColor === null) {
    throw invalidRequest('color and symbolColor must be opaque hex or rgb() colours')
  }
  const { height } = request
  if (
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height < MIN_TITLE_BAR_HEIGHT ||
    height > MAX_TITLE_BAR_HEIGHT
  ) {
    throw invalidRequest('height must be a number of pixels in range')
  }
  return { color, symbolColor, height: Math.round(height) }
}

export function validateAppMenuPopupRequest(raw: unknown): AppMenuPopupRequest {
  const { x, y } = plainObjectRequest(raw)
  if (!isCoordinate(x) || !isCoordinate(y) || x < 0 || y < 0) {
    throw invalidRequest('x and y must be non-negative finite numbers')
  }
  return { x: Math.round(x), y: Math.round(y) }
}

export function registerWindowsIpc(registrar: IpcRegistrar, registry: WindowRegistry): void {
  registrar.handle(
    IPC.windows.current,
    (_request, event) => ({ windowId: senderWindowId(event, registry) }),
    noRequest
  )

  registrar.handle(
    IPC.windows.open,
    (request, event) => {
      senderWindowId(event, registry)
      if (registry.count >= MAX_OPEN_WINDOWS) throw invalidRequest('Too many windows')
      registry.open(request)
    },
    validateOpenWindowRequest
  )

  registrar.handle(
    IPC.windows.tabMoved,
    ({ sourceWindowId, tabId }, event) => {
      const target = senderWindowId(event, registry)
      if (sourceWindowId === target || !registry.has(sourceWindowId)) {
        throw invalidRequest('Unknown source window')
      }
      registry.sendTo(sourceWindowId, IPC_EVENTS.tabs.removed, { tabId })
    },
    validateTabMovedRequest
  )

  registrar.handle(
    IPC.windows.setTitleBarColors,
    (colors, event) => registry.setTitleBarColors(senderWindowId(event, registry), colors),
    validateTitleBarColorsRequest
  )

  registrar.handle(
    IPC.windows.showAppMenu,
    (point, event) => registry.showAppMenu(senderWindowId(event, registry), point),
    validateAppMenuPopupRequest
  )
}
