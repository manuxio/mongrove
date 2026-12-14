import type { Tab } from './types'

/** Pure state transitions of the tab list, used by the tabs store (and its tests). */
export interface TabsSnapshot {
  tabs: Tab[]
  activeTabId: string | null
}

/** Adds a tab right after the active one (or at the end) and activates it. */
export function addTab(state: TabsSnapshot, tab: Tab): TabsSnapshot {
  const activeIndex = state.tabs.findIndex((t) => t.id === state.activeTabId)
  const insertAt = activeIndex === -1 ? state.tabs.length : activeIndex + 1
  const tabs = [...state.tabs.slice(0, insertAt), tab, ...state.tabs.slice(insertAt)]
  return { tabs, activeTabId: tab.id }
}

/**
 * Removes the tabs matching `predicate`. When the active tab goes away, the tab that took
 * its place (the one on its right, else the nearest on its left) becomes active.
 */
export function removeTabs(state: TabsSnapshot, predicate: (tab: Tab) => boolean): TabsSnapshot {
  const tabs = state.tabs.filter((t) => !predicate(t))
  if (tabs.length === state.tabs.length) return state
  if (tabs.some((t) => t.id === state.activeTabId)) return { tabs, activeTabId: state.activeTabId }

  const oldIndex = state.tabs.findIndex((t) => t.id === state.activeTabId)
  if (oldIndex === -1 || tabs.length === 0) return { tabs, activeTabId: tabs[0]?.id ?? null }
  // First surviving tab at or after the old position, else the last surviving one before it.
  const after = state.tabs.slice(oldIndex + 1).find((t) => !predicate(t))
  const before = state.tabs
    .slice(0, oldIndex)
    .reverse()
    .find((t) => !predicate(t))
  return { tabs, activeTabId: (after ?? before)?.id ?? null }
}

export function closeTabById(state: TabsSnapshot, id: string): TabsSnapshot {
  return removeTabs(state, (t) => t.id === id)
}

/** Moves the tab at `from` to index `to` (both clamped to the list). */
export function moveTabIndex(tabs: Tab[], from: number, to: number): Tab[] {
  if (tabs.length === 0) return tabs
  const last = tabs.length - 1
  const src = Math.min(last, Math.max(0, from))
  const dst = Math.min(last, Math.max(0, to))
  if (src === dst) return tabs
  const next = [...tabs]
  const [moved] = next.splice(src, 1)
  if (moved) next.splice(dst, 0, moved)
  return next
}

/** The id of the tab `step` positions away from the active one, wrapping around. */
export function cycleTabId(state: TabsSnapshot, step: number): string | null {
  const count = state.tabs.length
  if (count === 0) return null
  const index = state.tabs.findIndex((t) => t.id === state.activeTabId)
  const from = index === -1 ? 0 : index
  const next = (((from + step) % count) + count) % count
  return state.tabs[next]?.id ?? null
}

export function setTabReadOnly(tabs: Tab[], id: string, readOnly: boolean): Tab[] {
  return tabs.map((t) => (t.id === id && t.readOnly !== readOnly ? { ...t, readOnly } : t))
}

/**
 * Connections that were live in `previous` and are disconnected (or gone) in `next`: their
 * tabs are closed. A connection in `error` state keeps its tabs (it may reconnect).
 */
export function disconnectedConnections(
  previous: Record<string, { state: string } | undefined>,
  next: Record<string, { state: string } | undefined>
): string[] {
  const ids: string[] = []
  for (const [id, status] of Object.entries(previous)) {
    if (!status || status.state === 'disconnected') continue
    const now = next[id]
    if (!now || now.state === 'disconnected') ids.push(id)
  }
  return ids
}
