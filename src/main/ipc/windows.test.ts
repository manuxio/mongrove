import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC, IPC_EVENTS, type InvokeChannel } from '@shared/ipc-contract'
import { IPC_ERROR_CODES, type IpcResult } from '@shared/types/ipc'
import type { OpenWindowRequest } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionService } from '../services/session/session-service'
import { SettingsService } from '../services/settings/settings-service'
import { createInvokeListener, type InvokeEventLike, type IpcRegistrar } from './handler'
import { registerIpcWith } from './register'
import { validateAddRecentTabsRequest, validateWindowSession } from './session'
import type { SenderTrust } from './sender'
import type { AppMenuPopupRequest, TitleBarColorsRequest } from '@shared/types/window-chrome'
import {
  MAX_OPEN_WINDOWS,
  validateAppMenuPopupRequest,
  validateOpenWindowRequest,
  validateTabMovedRequest,
  validateTitleBarColorsRequest,
  type WindowRegistry
} from './windows'

const rendererDir = join(tmpdir(), 'mongrove-app', 'out', 'renderer')
const indexUrl = pathToFileURL(join(rendererDir, 'index.html')).href
const trust: SenderTrust = { rendererDir }
const tab = (id: string): { tab: { id: string }; state: null } => ({ tab: { id }, state: null })
const bounds = { x: 0, y: 0, width: 1280, height: 800, maximized: false }

/** A registry of fake windows: window N has webContents id N + 100. */
class FakeRegistry implements WindowRegistry {
  readonly ids = new Set<number>([1, 2])
  readonly opened: OpenWindowRequest[] = []
  readonly sent: Array<{ windowId: number; channel: string; payload: unknown }> = []
  readonly titleBars: Array<{ windowId: number; colors: TitleBarColorsRequest }> = []
  readonly menus: Array<{ windowId: number; point: AppMenuPopupRequest }> = []
  get count(): number {
    return this.ids.size
  }
  windowIdOf(webContentsId: number): number | undefined {
    return this.ids.has(webContentsId - 100) ? webContentsId - 100 : undefined
  }
  has(windowId: number): boolean {
    return this.ids.has(windowId)
  }
  open(request: OpenWindowRequest): void {
    this.opened.push(request)
  }
  sendTo(windowId: number, channel: string, payload: unknown): void {
    this.sent.push({ windowId, channel, payload })
  }
  setTitleBarColors(windowId: number, colors: TitleBarColorsRequest): void {
    this.titleBars.push({ windowId, colors })
  }
  showAppMenu(windowId: number, point: AppMenuPopupRequest): void {
    this.menus.push({ windowId, point })
  }
}

describe('windows and session request validation', () => {
  it('validates windows:open', () => {
    expect(validateOpenWindowRequest(undefined)).toEqual({})
    expect(validateOpenWindowRequest({ tabs: [tab('a')], screenX: 10.6, screenY: -5 })).toEqual({
      tabs: [tab('a')],
      screenX: 11,
      screenY: -5
    })
    for (const bad of [
      'x',
      { tabs: 'x' },
      { tabs: [{ tab: 1 }] },
      { screenX: 1 },
      { screenX: NaN, screenY: 1 },
      { screenX: 1e9, screenY: 1 }
    ]) {
      expect(() => validateOpenWindowRequest(bad), JSON.stringify(bad)).toThrow()
    }
  })

  it('validates windows:tabMoved', () => {
    expect(validateTabMovedRequest({ sourceWindowId: 2, tabId: 't', x: 1 })).toEqual({
      sourceWindowId: 2,
      tabId: 't'
    })
    for (const bad of [
      { sourceWindowId: '2', tabId: 't' },
      { sourceWindowId: 1.5, tabId: 't' }
    ]) {
      expect(() => validateTabMovedRequest(bad)).toThrow()
    }
    expect(() => validateTabMovedRequest({ sourceWindowId: 2, tabId: '' })).toThrow()
  })

  it('validates windows:setTitleBarColors', () => {
    expect(
      validateTitleBarColorsRequest({
        color: 'rgb(250, 251, 251)',
        symbolColor: '#ABC',
        height: 47.4,
        extra: 1
      })
    ).toEqual({ color: '#fafbfb', symbolColor: '#aabbcc', height: 47 })
    for (const bad of [
      'x',
      { color: '#fff', symbolColor: '#000' },
      { color: 'red', symbolColor: '#000', height: 47 },
      { color: '#fff', symbolColor: 'url(x)', height: 47 },
      { color: 'rgba(0, 0, 0, 0.5)', symbolColor: '#000', height: 47 },
      { color: '#fff', symbolColor: '#000', height: 2 },
      { color: '#fff', symbolColor: '#000', height: 1000 },
      { color: '#fff', symbolColor: '#000', height: NaN }
    ]) {
      expect(() => validateTitleBarColorsRequest(bad), JSON.stringify(bad)).toThrow()
    }
  })

  it('validates windows:showAppMenu', () => {
    expect(validateAppMenuPopupRequest({ x: 8.4, y: 40.6 })).toEqual({ x: 8, y: 41 })
    for (const bad of [undefined, { x: 1 }, { x: -1, y: 0 }, { x: '1', y: 1 }, { x: 1e9, y: 0 }]) {
      expect(() => validateAppMenuPopupRequest(bad), JSON.stringify(bad)).toThrow()
    }
  })

  it('validates session:save and session:addRecentTabs', () => {
    expect(() => validateWindowSession({ tabs: 'x' })).toThrow()
    expect(
      validateAddRecentTabsRequest({ connectionId: 'c', tabs: [tab('a')], activeTabId: null })
    ).toEqual({ connectionId: 'c', tabs: [tab('a')], activeTabId: null })
    for (const bad of [
      { connectionId: '', tabs: [] },
      { connectionId: 'c', tabs: 'x' },
      { connectionId: 'c', tabs: Array.from({ length: 51 }, (_, i) => tab(`${i}`)) },
      { connectionId: 'c', tabs: [], activeTabId: 3 }
    ]) {
      expect(() => validateAddRecentTabsRequest(bad)).toThrow()
    }
  })
})

describe('windows and session IPC', () => {
  type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<IpcResult<unknown>>

  let dir: string
  let handlers: Map<string, Listener>
  let registrar: IpcRegistrar
  let registry: FakeRegistry
  let sessions: SessionService

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-windows-ipc-'))
    handlers = new Map()
    registrar = {
      handle(channel, handler, validate) {
        handlers.set(channel, createInvokeListener(channel, handler, validate, trust, vi.fn()))
      }
    }
    registry = new FakeRegistry()
    sessions = new SessionService(dir, { writeDelayMs: 10, log: vi.fn() })
    await sessions.load()
    const settingsService = new SettingsService(dir)
    await settingsService.load()
    registerIpcWith({
      registrar,
      broadcast: vi.fn(),
      getAppInfo: () => ({
        mode: 'desktop',
        user: null,
        version: '0',
        platform: 'linux',
        systemLocale: 'en'
      }),
      settingsService,
      windows: registry,
      sessions
    })
  })

  afterEach(async () => {
    await sessions.flush()
    sessions.dispose()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })

  /** Calls a channel as the window `windowId` (undefined: a sender that is not a window). */
  function call(
    channel: InvokeChannel,
    windowId: number | undefined,
    arg?: unknown
  ): Promise<IpcResult<unknown>> {
    const listener = handlers.get(channel)
    if (!listener) throw new Error(`No handler for ${channel}`)
    const event: InvokeEventLike = {
      senderFrame: { url: indexUrl },
      ...(windowId === undefined ? {} : { sender: { id: windowId + 100 } })
    }
    return listener(event, arg)
  }

  const invalid = { ok: false, error: { code: IPC_ERROR_CODES.invalidRequest } }

  it('tells a window its id and rejects unknown senders', async () => {
    expect(await call(IPC.windows.current, 2)).toEqual({ ok: true, value: { windowId: 2 } })
    expect(await call(IPC.windows.current, 9)).toMatchObject(invalid)
    expect(await call(IPC.windows.current, undefined)).toMatchObject(invalid)
  })

  it('opens windows with validated requests, up to a limit', async () => {
    const request = { tabs: [tab('a')], screenX: 5, screenY: 6 }
    expect(await call(IPC.windows.open, 1, request)).toEqual({ ok: true, value: undefined })
    expect(registry.opened).toEqual([request])
    expect(await call(IPC.windows.open, 1, { tabs: 'x' })).toMatchObject(invalid)
    for (let id = 3; id <= MAX_OPEN_WINDOWS; id++) registry.ids.add(id)
    expect(await call(IPC.windows.open, 1, {})).toMatchObject(invalid)
  })

  it('sends tabs:removed to the source window only', async () => {
    expect(await call(IPC.windows.tabMoved, 1, { sourceWindowId: 2, tabId: 't' })).toEqual({
      ok: true,
      value: undefined
    })
    expect(registry.sent).toEqual([
      { windowId: 2, channel: IPC_EVENTS.tabs.removed, payload: { tabId: 't' } }
    ])
    expect(await call(IPC.windows.tabMoved, 1, { sourceWindowId: 7, tabId: 't' })).toMatchObject(
      invalid
    )
    expect(await call(IPC.windows.tabMoved, 1, { sourceWindowId: 1, tabId: 't' })).toMatchObject(
      invalid
    )
  })

  it("recolours the sender window's title bar only", async () => {
    const colors = { color: '#ffffff', symbolColor: 'rgb(0, 0, 0)', height: 47 }
    expect(await call(IPC.windows.setTitleBarColors, 2, colors)).toEqual({
      ok: true,
      value: undefined
    })
    expect(registry.titleBars).toEqual([
      { windowId: 2, colors: { color: '#ffffff', symbolColor: '#000000', height: 47 } }
    ])
    expect(await call(IPC.windows.setTitleBarColors, 9, colors)).toMatchObject(invalid)
    expect(
      await call(IPC.windows.setTitleBarColors, 1, { ...colors, color: 'javascript:1' })
    ).toMatchObject(invalid)
    expect(registry.titleBars).toHaveLength(1)
  })

  it('pops up the application menu in the sender window', async () => {
    expect(await call(IPC.windows.showAppMenu, 1, { x: 8, y: 44 })).toEqual({
      ok: true,
      value: undefined
    })
    expect(registry.menus).toEqual([{ windowId: 1, point: { x: 8, y: 44 } }])
    expect(await call(IPC.windows.showAppMenu, undefined, { x: 8, y: 44 })).toMatchObject(invalid)
  })

  it("loads and saves the sender window's session", async () => {
    sessions.track(1, bounds, null)
    const session = { tabs: [tab('a')], activeTabId: 'a', connectionIds: ['c'] }
    sessions.track(2, bounds, session)
    expect(await call(IPC.session.load, 1)).toEqual({ ok: true, value: null })
    expect(await call(IPC.session.load, 2)).toEqual({ ok: true, value: session })

    const next = { tabs: [], activeTabId: null, connectionIds: [] }
    expect(await call(IPC.session.save, 1, next)).toEqual({ ok: true, value: undefined })
    expect(sessions.getSession(1)).toEqual(next)
    expect(await call(IPC.session.save, 1, { tabs: 5 })).toMatchObject(invalid)
    expect(await call(IPC.session.save, 9, next)).toMatchObject(invalid)
  })

  it('shares recent tabs between windows', async () => {
    const add = { connectionId: 'c1', tabs: [tab('a')], activeTabId: 'a' }
    expect(await call(IPC.session.addRecentTabs, 1, add)).toEqual({ ok: true, value: undefined })
    await call(IPC.session.addRecentTabs, 2, {
      ...add,
      tabs: [tab('a'), tab('b')],
      activeTabId: null
    })
    expect(await call(IPC.session.recentTabs, 2, { connectionId: 'c1' })).toMatchObject({
      ok: true,
      value: { tabs: [tab('a'), tab('b')], activeTabId: 'a' }
    })
    expect(await call(IPC.session.clearRecentTabs, 1, { connectionId: 'c1' })).toEqual({
      ok: true,
      value: undefined
    })
    expect(await call(IPC.session.recentTabs, 1, { connectionId: 'c1' })).toEqual({
      ok: true,
      value: null
    })
    expect(await call(IPC.session.recentTabs, 1, {})).toMatchObject(invalid)
  })
})
