import type { JsonValue } from '@shared/bson-serialize'
import type {
  RecentConnectionTabs,
  TabSnapshot,
  WindowBounds,
  WindowSession
} from '@shared/types/session'

/**
 * Validation of session data. Both `session.json` and IPC requests are untrusted: anything
 * with a bad shape is rejected (returns null) instead of being partially trusted.
 */

export const SESSION_FILE_VERSION = 1
export const MAX_TABS_PER_WINDOW = 200
/**
 * Maximum serialised size of one window's session, and of one connection's recent tabs
 * (UTF-8 bytes of the JSON).
 */
export const MAX_SESSION_BYTES = 1_000_000
export const MAX_SAVED_WINDOWS = 50
export const MAX_CONNECTION_IDS = 200
/** Caps of the shared recent tabs: connections, tabs per connection, total JSON size. */
export const MAX_RECENT_CONNECTIONS = 100
export const MAX_RECENT_TABS_PER_CONNECTION = 50
export const MAX_RECENT_TABS_BYTES = 5_000_000
export const MAX_ID_LENGTH = 1024
/** Maximum nesting of the opaque tab JSON (guards against stack exhaustion). */
export const MAX_JSON_DEPTH = 64
/** Bounds coordinates beyond this are nonsense on any real display setup. */
export const MAX_COORDINATE = 100_000

export interface SavedWindow {
  bounds: WindowBounds
  session: WindowSession
}

export interface SessionFile {
  version: typeof SESSION_FILE_VERSION
  windows: SavedWindow[]
  /** Tabs of disconnected connections, shared by all windows. */
  recentTabs: Record<string, RecentConnectionTabs>
}

export function emptySession(): WindowSession {
  return { tabs: [], activeTabId: null, connectionIds: [] }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** True if `value` is plain JSON (finite numbers, plain objects and arrays, bounded depth). */
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > MAX_JSON_DEPTH) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1))
  if (isPlainObject(value)) {
    return Object.values(value).every((item) => isJsonValue(item, depth + 1))
  }
  return false
}

/** UTF-8 size of the JSON text of `value`. */
export function jsonByteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
}

/** The tab's id if the opaque tab model has a string `id`, else null. */
export function tabIdOf(snapshot: TabSnapshot | undefined): string | null {
  const tab = snapshot?.tab
  return isPlainObject(tab) && isId(tab['id']) ? tab['id'] : null
}

/**
 * Validates an array of tab snapshots: at most `MAX_TABS_PER_WINDOW`, each `{ tab, state }`
 * of plain JSON, `MAX_SESSION_BYTES` in total. Unknown keys are dropped.
 */
export function sanitizeTabSnapshots(raw: unknown): TabSnapshot[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_TABS_PER_WINDOW) return null
  const tabs: TabSnapshot[] = []
  for (const item of raw) {
    if (!isPlainObject(item)) return null
    const { tab, state } = item
    if (tab === undefined || state === undefined) return null
    if (!isJsonValue(tab) || !isJsonValue(state)) return null
    tabs.push({ tab, state })
  }
  return jsonByteSize(tabs) <= MAX_SESSION_BYTES ? tabs : null
}

export function sanitizeWindowSession(raw: unknown): WindowSession | null {
  if (!isPlainObject(raw)) return null
  const tabs = sanitizeTabSnapshots(raw['tabs'])
  if (tabs === null) return null
  const activeTabId = raw['activeTabId'] ?? null
  if (activeTabId !== null && !isId(activeTabId)) return null
  const rawIds = raw['connectionIds'] ?? []
  if (!Array.isArray(rawIds) || rawIds.length > MAX_CONNECTION_IDS) return null
  if (!rawIds.every(isId)) return null
  const session: WindowSession = { tabs, activeTabId, connectionIds: [...new Set(rawIds)] }
  return jsonByteSize(session) <= MAX_SESSION_BYTES ? session : null
}

/** Validates one connection's recent tabs (at most `MAX_RECENT_TABS_PER_CONNECTION`). */
export function sanitizeRecentConnectionTabs(raw: unknown): RecentConnectionTabs | null {
  if (!isPlainObject(raw)) return null
  const rawTabs = raw['tabs']
  if (!Array.isArray(rawTabs) || rawTabs.length > MAX_RECENT_TABS_PER_CONNECTION) return null
  const tabs = sanitizeTabSnapshots(rawTabs)
  const activeTabId = raw['activeTabId'] ?? null
  const closedAt = raw['closedAt']
  if (tabs === null || (activeTabId !== null && !isId(activeTabId))) return null
  if (typeof closedAt !== 'string' || closedAt.length === 0 || closedAt.length > 64) return null
  return { tabs, activeTabId, closedAt }
}

/**
 * Validates the shared recent tabs of `session.json`: invalid entries are dropped, then the
 * caps (`MAX_RECENT_CONNECTIONS`, `MAX_RECENT_TABS_BYTES`) evict the oldest connections.
 * The result has a null prototype, so ids such as "__proto__" stay ordinary keys.
 */
export function sanitizeRecentTabs(raw: unknown): Record<string, RecentConnectionTabs> {
  const result = Object.create(null) as Record<string, RecentConnectionTabs>
  if (!isPlainObject(raw)) return result
  for (const [connectionId, value] of Object.entries(raw)) {
    const entry = isId(connectionId) ? sanitizeRecentConnectionTabs(value) : null
    if (entry) result[connectionId] = entry
  }
  return capRecentTabs(result)
}

/** Evicts the oldest connections (by `closedAt`) until the caps are met. Mutates and returns. */
export function capRecentTabs(
  recent: Record<string, RecentConnectionTabs>
): Record<string, RecentConnectionTabs> {
  const oldestFirst = Object.keys(recent).sort((a, b) =>
    recent[a]!.closedAt < recent[b]!.closedAt
      ? -1
      : recent[a]!.closedAt > recent[b]!.closedAt
        ? 1
        : 0
  )
  let count = oldestFirst.length
  let size = jsonByteSize(recent)
  for (const connectionId of oldestFirst) {
    if (count <= MAX_RECENT_CONNECTIONS && size <= MAX_RECENT_TABS_BYTES) break
    size -= jsonByteSize({ [connectionId]: recent[connectionId] })
    delete recent[connectionId]
    count--
  }
  return recent
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
}

function isLength(value: unknown): value is number {
  return isCoordinate(value) && value >= 1
}

export function sanitizeWindowBounds(raw: unknown): WindowBounds | null {
  if (!isPlainObject(raw)) return null
  const { x, y, width, height, maximized } = raw
  if (!isCoordinate(x) || !isCoordinate(y) || !isLength(width) || !isLength(height)) return null
  if (maximized !== undefined && typeof maximized !== 'boolean') return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    maximized: maximized ?? false
  }
}

/**
 * Validates the content of `session.json`. A bad top-level shape or unknown version means
 * "start fresh"; single invalid windows and recent-tab entries are dropped.
 */
export function sanitizeSessionFile(raw: unknown): SessionFile {
  const file: SessionFile = { version: SESSION_FILE_VERSION, windows: [], recentTabs: {} }
  if (!isPlainObject(raw) || raw['version'] !== SESSION_FILE_VERSION) return file
  const windows = Array.isArray(raw['windows']) ? raw['windows'] : []
  for (const entry of windows.slice(0, MAX_SAVED_WINDOWS)) {
    if (!isPlainObject(entry)) continue
    const bounds = sanitizeWindowBounds(entry['bounds'])
    const session = sanitizeWindowSession(entry['session'])
    if (bounds && session) file.windows.push({ bounds, session })
  }
  file.recentTabs = sanitizeRecentTabs(raw['recentTabs'])
  return file
}
