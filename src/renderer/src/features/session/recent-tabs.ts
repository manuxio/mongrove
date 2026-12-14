/**
 * Recent tabs by connection: when a connection is disconnected its tabs are closed, but a
 * snapshot is handed to main (shared by every window) and offered again when the user
 * reconnects from a window. Pure functions, unit-tested.
 */
import type { TabSnapshot } from '@shared/types/session'
import { RESTORE_TABS_MODES, type RestoreTabsMode } from '@shared/types/settings'
import { parseSnapshots, type ValidSnapshot } from '../tabs/snapshot'

/** Most tabs remembered per connection. */
export const MAX_RECENT_TABS = 50

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The part of a connection's closing tabs to remember: at most `MAX_RECENT_TABS`, and the
 * active tab only when it is one of them.
 */
export function recentTabsToRecord(
  tabs: TabSnapshot[],
  activeTabId: string | null
): { tabs: TabSnapshot[]; activeTabId: string | null } {
  const kept = tabs.slice(0, MAX_RECENT_TABS)
  const ids = new Set(parseSnapshots(kept).map((s) => s.tab.id))
  return { tabs: kept, activeTabId: activeTabId && ids.has(activeTabId) ? activeTabId : null }
}

/**
 * The tabs to re-create from a remembered snapshot (validated: it comes from main/disk;
 * tabs of another connection are dropped) and the one to activate.
 */
export function planRecentRestore(
  connectionId: string,
  entry: unknown
): { tabs: ValidSnapshot[]; activeTabId: string | null } {
  if (!isRecord(entry)) return { tabs: [], activeTabId: null }
  const tabs = parseSnapshots(entry['tabs']).filter((s) => s.tab.connectionId === connectionId)
  const active = entry['activeTabId']
  const activeTabId =
    typeof active === 'string' && tabs.some((s) => s.tab.id === active) ? active : null
  return { tabs, activeTabId }
}

/** The "restore tabs on reconnect" setting; anything missing or unknown means 'ask'. */
export function restoreTabsMode(settings: unknown): RestoreTabsMode {
  const reconnect = isRecord(settings) ? settings['reconnect'] : undefined
  const mode = isRecord(reconnect) ? reconnect['restoreTabs'] : undefined
  return RESTORE_TABS_MODES.find((m) => m === mode) ?? 'ask'
}

/** What to do when the user connects a connection that has `count` remembered tabs. */
export function reconnectAction(mode: RestoreTabsMode, count: number): 'ask' | 'restore' | 'none' {
  if (count === 0 || mode === 'never') return 'none'
  return mode === 'always' ? 'restore' : 'ask'
}

/** The setting to store when "Don't ask again" is ticked, for the button pressed. */
export function dontAskAgainMode(restore: boolean): RestoreTabsMode {
  return restore ? 'always' : 'never'
}
