/**
 * Tab snapshots: a tab plus the per-tab state the user typed or chose, as plain JSON. They
 * travel to disk (session restore) and between windows (drag), so everything read back is
 * validated: an invalid tab is dropped. Pure functions, unit-tested.
 */
import type { JsonValue } from '@shared/bson-serialize'
import type { TabSnapshot } from '@shared/types/session'
import { COLLECTION_TAB_KINDS, isCollectionTab, type CollectionTab, type Tab } from './types'

/** Drag-and-drop type carrying a dragged tab (`DraggedTab` as JSON). */
export const TAB_DRAG_TYPE = 'application/x-mongrove-tab'

/** Longest accepted id / name in a snapshot (defensive bound, far above real values). */
const MAX_TEXT = 1024

/** A validated snapshot: the tab model and its (still unvalidated) feature state. */
export interface ValidSnapshot {
  tab: Tab
  state: unknown
}

/** What a tab drag carries between windows. */
export interface DraggedTab {
  sourceWindowId: number
  snapshot: TabSnapshot
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
}

/**
 * The tab model as plain JSON (SmartShell and Users and roles tabs have no collection, a GridFS
 * tab a bucket).
 */
export function tabToJson(tab: Tab): JsonValue {
  const json: Record<string, JsonValue> = {
    id: tab.id,
    kind: tab.kind,
    connectionId: tab.connectionId,
    database: tab.database,
    readOnly: tab.readOnly
  }
  if (tab.kind === 'gridfs') json['bucket'] = tab.bucket
  else if (isCollectionTab(tab)) json['collection'] = tab.collection
  return json
}

/** Parses a tab model; null when it is not a valid, known tab. */
export function parseTab(value: unknown): Tab | null {
  if (!isRecord(value)) return null
  const { id, kind, connectionId, database, collection, readOnly } = value
  if (!isText(id) || !isText(connectionId)) return null
  // A Users and roles tab may list every database (`database` is then '').
  if (kind === 'users') {
    if (typeof database !== 'string' || database.length > MAX_TEXT) return null
    return { id, kind, connectionId, database, readOnly: readOnly === true }
  }
  if (!isText(database)) return null
  if (
    kind === 'shell' ||
    kind === 'serverStatus' ||
    kind === 'profiler' ||
    kind === 'databaseStats'
  ) {
    return { id, kind, connectionId, database, readOnly: readOnly === true }
  }
  if (kind === 'gridfs') {
    const bucket = value['bucket']
    if (!isText(bucket)) return null
    return { id, kind, connectionId, database, bucket, readOnly: readOnly === true }
  }
  if (!COLLECTION_TAB_KINDS.includes(kind as CollectionTab['kind'])) return null
  if (!isText(collection)) return null
  const tab: Tab = {
    id,
    kind: kind as CollectionTab['kind'],
    connectionId,
    database,
    collection,
    readOnly: readOnly === true
  }
  return tab
}

/** Parses one snapshot; null when the tab is invalid or of an unknown kind. */
export function parseSnapshot(value: unknown): ValidSnapshot | null {
  if (!isRecord(value)) return null
  const tab = parseTab(value['tab'])
  return tab ? { tab, state: value['state'] ?? null } : null
}

/** Parses a list of snapshots, dropping the invalid ones. */
export function parseSnapshots(value: unknown): ValidSnapshot[] {
  if (!Array.isArray(value)) return []
  return value.map(parseSnapshot).filter((s): s is ValidSnapshot => s !== null)
}

/**
 * Gives every snapshot an id not used by `takenIds` nor by an earlier snapshot of the list
 * (a tab keeps its id when it can). Returns the snapshots and a map old id → new id for
 * those that changed.
 */
export function resolveIdCollisions(
  snapshots: ValidSnapshot[],
  takenIds: Iterable<string>,
  newId: () => string
): { snapshots: ValidSnapshot[]; renamed: Map<string, string> } {
  const taken = new Set(takenIds)
  const renamed = new Map<string, string>()
  const result = snapshots.map((snapshot) => {
    let id = snapshot.tab.id
    if (taken.has(id)) {
      do {
        id = newId()
      } while (taken.has(id))
      renamed.set(snapshot.tab.id, id)
    }
    taken.add(id)
    return id === snapshot.tab.id ? snapshot : { ...snapshot, tab: { ...snapshot.tab, id } }
  })
  return { snapshots: result, renamed }
}

/** Parses the payload of a tab drag; null when it is not a valid Mongrove tab. */
export function parseDraggedTab(
  text: string
): { sourceWindowId: number; snapshot: ValidSnapshot } | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const { sourceWindowId } = value
  if (typeof sourceWindowId !== 'number' || !Number.isInteger(sourceWindowId)) return null
  const snapshot = parseSnapshot(value['snapshot'])
  return snapshot ? { sourceWindowId, snapshot } : null
}

/**
 * Insertion index for a drop at `clientX`: the number of tabs whose centre is left of the
 * pointer. `excludeIndex` skips the dragged tab itself (reordering within a strip).
 */
export function dropIndex(
  rects: readonly { left: number; width: number }[],
  clientX: number,
  excludeIndex = -1
): number {
  return rects.filter((rect, i) => i !== excludeIndex && rect.left + rect.width / 2 < clientX)
    .length
}

/** True when a screen point lies outside the window's outer bounds. */
export function isOutsideWindow(
  point: { screenX: number; screenY: number },
  bounds: { screenX: number; screenY: number; outerWidth: number; outerHeight: number }
): boolean {
  return (
    point.screenX < bounds.screenX ||
    point.screenY < bounds.screenY ||
    point.screenX >= bounds.screenX + bounds.outerWidth ||
    point.screenY >= bounds.screenY + bounds.outerHeight
  )
}
