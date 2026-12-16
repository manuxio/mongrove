import { tabCollection, type Tab } from './types'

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

/**
 * Removes the tabs in `ids`. The active tab stays active when it is kept; otherwise
 * `activate` becomes active when it is kept, else the usual neighbour (see `removeTabs`).
 */
export function closeTabsById(
  state: TabsSnapshot,
  ids: ReadonlySet<string>,
  activate?: string | null
): TabsSnapshot {
  const next = removeTabs(state, (t) => ids.has(t.id))
  if (next === state || next.activeTabId === state.activeTabId) return next
  if (activate && next.tabs.some((t) => t.id === activate))
    return { ...next, activeTabId: activate }
  return next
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

/**
 * Inserts `added` at `index` (clamped; default: the end) and activates `activeTabId` when it
 * is one of the tabs, else the first inserted tab. Tabs already present (same id) are not
 * duplicated.
 */
export function insertTabs(
  state: TabsSnapshot,
  added: Tab[],
  index: number = state.tabs.length,
  activeTabId?: string | null
): TabsSnapshot {
  const present = new Set(state.tabs.map((t) => t.id))
  const fresh = added.filter((t) => !present.has(t.id))
  if (fresh.length === 0) return state
  const at = Math.min(state.tabs.length, Math.max(0, index))
  const tabs = [...state.tabs.slice(0, at), ...fresh, ...state.tabs.slice(at)]
  const active =
    activeTabId && tabs.some((t) => t.id === activeTabId) ? activeTabId : (fresh[0]?.id ?? null)
  return { tabs, activeTabId: active }
}

/** The bulk close actions of a tab's context menu (features/tab-close-actions.md). */
export type CloseAction =
  'others' | 'right' | 'left' | 'otherCollections' | 'otherDatabases' | 'otherConnections' | 'all'

/** Menu order of the bulk close actions. */
export const CLOSE_ACTIONS: readonly CloseAction[] = [
  'others',
  'right',
  'left',
  'otherCollections',
  'otherDatabases',
  'otherConnections',
  'all'
]

/**
 * The ids of the tabs that `action`, chosen on the tab `clickedId`, closes, in strip order.
 * Empty when the action would close nothing (the menu disables it) or when the clicked tab
 * is not in the list. "Other collections" keeps the tabs on the clicked tab's collection
 * (same connection and database): a SmartShell tab has no collection, so it closes nothing.
 */
export function tabsToClose(
  tabs: readonly Tab[],
  clickedId: string,
  action: CloseAction
): string[] {
  const index = tabs.findIndex((t) => t.id === clickedId)
  const clicked = tabs[index]
  if (!clicked) return []
  const sameDatabase = (t: Tab): boolean =>
    t.connectionId === clicked.connectionId && t.database === clicked.database
  const collection = tabCollection(clicked)
  let close: (t: Tab, i: number) => boolean
  switch (action) {
    case 'others':
      close = (_t, i) => i !== index
      break
    case 'right':
      close = (_t, i) => i > index
      break
    case 'left':
      close = (_t, i) => i < index
      break
    case 'otherCollections':
      if (collection === null) return []
      close = (t) => !sameDatabase(t) || tabCollection(t) !== collection
      break
    case 'otherDatabases':
      close = (t) => !sameDatabase(t)
      break
    case 'otherConnections':
      close = (t) => t.connectionId !== clicked.connectionId
      break
    case 'all':
      close = () => true
      break
  }
  return tabs.filter(close).map((t) => t.id)
}
