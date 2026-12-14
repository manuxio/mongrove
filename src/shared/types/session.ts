import type { JsonValue } from '../bson-serialize'

/**
 * A tab as it travels between windows (drag) and to disk (session restore). The renderer
 * owns the shape of `tab` and `state`; main stores and forwards them without looking inside.
 * `state` must be plain JSON (BSON values in it as canonical EJSON).
 */
export interface TabSnapshot {
  /** The tab model (features/tabs/types.ts), plain JSON. */
  tab: JsonValue
  /** Per-tab UI state (query fields, page, view…), plain JSON. Never results or secrets. */
  state: JsonValue
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
}

/** What a window saves continuously and gets back after a restart (§22). */
export interface WindowSession {
  tabs: TabSnapshot[]
  activeTabId: string | null
  /** Connections that were open in this window, reconnected on restore. */
  connectionIds: string[]
}

/**
 * Tabs of a connection that was disconnected, offered again on reconnect. Shared by all
 * windows and persisted with the session.
 */
export interface RecentConnectionTabs {
  tabs: TabSnapshot[]
  activeTabId: string | null
  /** ISO date of when the connection's tabs were last closed. */
  closedAt: string
}

export interface RecentTabsRequest {
  connectionId: string
}

export interface AddRecentTabsRequest {
  connectionId: string
  tabs: TabSnapshot[]
  activeTabId: string | null
}

export interface OpenWindowRequest {
  /** Tabs to open in the new window (e.g. a tab dragged out of a window). */
  tabs?: TabSnapshot[]
  /** Screen position of the new window's top-left corner (where the tab was dropped). */
  screenX?: number
  screenY?: number
}

export interface TabMovedRequest {
  /** The window the tab was dragged from. */
  sourceWindowId: number
  tabId: string
}

export interface TabRemovedEvent {
  tabId: string
}
