/**
 * Session restore planning and session building (PROJECT.md §22). Pure functions: the
 * session comes from disk, so it is validated piece by piece and what is unusable dropped.
 */
import type { TabSnapshot, WindowSession } from '@shared/types/session'
import { parseSnapshots, type ValidSnapshot } from '../tabs/snapshot'

export interface RestorePlan {
  /** Tabs to restore, in order. */
  tabs: ValidSnapshot[]
  /** The tab to activate (an id among `tabs`), or null. */
  activeTabId: string | null
  /** Connections to (re)connect: the window's open connections plus those its tabs need. */
  connectIds: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Decides what to restore from a loaded session. `savedConnectionIds` are the connections
 * that still exist (null when unknown: nothing is dropped for that reason). Tabs of a
 * connection that no longer exists are dropped; connections that exist are reconnected
 * even if connecting then fails (their tabs stay and show the error).
 */
export function planRestore(
  session: unknown,
  savedConnectionIds: ReadonlySet<string> | null
): RestorePlan {
  const empty: RestorePlan = { tabs: [], activeTabId: null, connectIds: [] }
  if (!isRecord(session)) return empty
  const exists = (id: string): boolean => savedConnectionIds?.has(id) ?? true

  const tabs = parseSnapshots(session['tabs']).filter((s) => exists(s.tab.connectionId))
  // Two snapshots with the same id: keep the first.
  const seen = new Set<string>()
  const unique = tabs.filter((s) => {
    if (seen.has(s.tab.id)) return false
    seen.add(s.tab.id)
    return true
  })

  const savedActive = session['activeTabId']
  const activeTabId =
    typeof savedActive === 'string' && seen.has(savedActive)
      ? savedActive
      : (unique[0]?.tab.id ?? null)

  const rawConnections = Array.isArray(session['connectionIds']) ? session['connectionIds'] : []
  const connectIds: string[] = []
  const add = (id: string): void => {
    if (exists(id) && !connectIds.includes(id)) connectIds.push(id)
  }
  for (const id of rawConnections) if (typeof id === 'string' && id.length > 0) add(id)
  for (const s of unique) add(s.tab.connectionId)

  return { tabs: unique, activeTabId, connectIds }
}

/** The session to save for this window. */
export function buildSession(
  tabs: TabSnapshot[],
  activeTabId: string | null,
  connectionIds: readonly string[]
): WindowSession {
  return { tabs, activeTabId, connectionIds: [...connectionIds] }
}

/** Stable text form of a session, to skip saving when nothing changed. */
export function sessionKey(session: WindowSession): string {
  return JSON.stringify(session)
}
