/**
 * Pure state logic of the document editor (features/document-editing.md, mockup 10): the
 * rows of the Fields tab, their change markers, adding fields, key validation and the save
 * rules. Kept free of React so it can be unit tested.
 */
import { calculateObjectSize } from 'bson'
import type { DocumentChange } from '@shared/documents/diff'
import { sameValue } from '@shared/documents/diff'
import { getAtPath, isPathPrefix, setAtPath, type DocumentPath } from '@shared/documents/paths'
import { editableTypeOf, isPlainDocument, type EditableType } from '@shared/documents/typed-values'

export type DocumentEditorMode = 'add' | 'edit' | 'view'

/** Largest BSON document MongoDB stores. */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024

/** Stable string id of a path (used as React key and in sets/maps). */
export function pathId(path: DocumentPath): string {
  return JSON.stringify(path)
}

export function pathFromId(id: string): string[] {
  const parsed = JSON.parse(id) as unknown
  return Array.isArray(parsed) ? parsed.map(String) : []
}

export interface FieldRow {
  id: string
  path: DocumentPath
  /** Field name, or the index for array elements. */
  key: string
  depth: number
  value: unknown
  /** Null for values that cannot be edited as one value (DBRef, Symbol, Undefined). */
  type: EditableType | null
  /** The row is an element of an array (its key is an index, not renamable). */
  inArray: boolean
  /** Object or array: has + / −. */
  container: boolean
  expanded: boolean
  childCount: number
}

function childEntries(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) return value.map((item, i) => [String(i), item])
  if (isPlainDocument(value)) return Object.entries(value)
  return []
}

/** The visible rows: every field of the document, and the children of expanded containers. */
export function flattenRows(document: unknown, expanded: ReadonlySet<string>): FieldRow[] {
  const rows: FieldRow[] = []
  const visit = (container: unknown, path: string[], depth: number): void => {
    const inArray = Array.isArray(container)
    for (const [key, value] of childEntries(container)) {
      const childPath = [...path, key]
      const id = pathId(childPath)
      const type = editableTypeOf(value)
      const isContainerRow = type === 'object' || type === 'array'
      const isExpanded = isContainerRow && expanded.has(id)
      rows.push({
        id,
        path: childPath,
        key,
        depth,
        value,
        type,
        inArray,
        container: isContainerRow,
        expanded: isExpanded,
        childCount: childEntries(value).length
      })
      if (isExpanded) visit(value, childPath, depth + 1)
    }
  }
  visit(document, [], 0)
  return rows
}

export type RowStatus = 'new' | 'changed'

/** Markers of the rows from the changes: new rows (green) and changed rows (amber). */
export function changeStatuses(changes: readonly DocumentChange[]): Map<string, RowStatus> {
  const statuses = new Map<string, RowStatus>()
  for (const change of changes) {
    if (change.path.length === 0 || change.kind === 'removed') continue
    statuses.set(pathId(change.path), change.kind === 'added' ? 'new' : 'changed')
  }
  return statuses
}

/** Status of a row: its own, or `new` when it is inside an added container. */
export function rowStatus(
  path: DocumentPath,
  statuses: ReadonlyMap<string, RowStatus>
): RowStatus | null {
  const own = statuses.get(pathId(path))
  if (own) return own
  for (let length = path.length - 1; length > 0; length--) {
    if (statuses.get(pathId(path.slice(0, length))) === 'new') return 'new'
  }
  return null
}

/** `base`, or `base2`, `base3`… so that the key is not already in the object. */
export function uniqueKey(container: Record<string, unknown>, base: string): string {
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(container, key)
  if (!has(base)) return base
  for (let n = 2; ; n++) {
    const key = `${base}${n}`
    if (!has(key)) return key
  }
}

/**
 * Where *Add field* adds: inside the selected row when it is an expanded object or array,
 * otherwise at the end of the document.
 */
export function addTarget(
  document: unknown,
  selected: DocumentPath | null,
  expanded: ReadonlySet<string>
): DocumentPath {
  if (!selected || selected.length === 0) return []
  const value = getAtPath(document, selected)
  const type = editableTypeOf(value)
  if ((type === 'object' || type === 'array') && expanded.has(pathId(selected))) return selected
  return []
}

/** Adds an empty String field (or array element) at the end of a container. */
export function addField<T extends Record<string, unknown>>(
  document: T,
  containerPath: DocumentPath,
  baseKey: string
): { document: T; path: string[] } {
  const container = containerPath.length === 0 ? document : getAtPath(document, containerPath)
  const key = Array.isArray(container)
    ? String(container.length)
    : uniqueKey(isPlainDocument(container) ? container : {}, baseKey)
  const path = [...containerPath, key]
  return { document: setAtPath(document, path, ''), path }
}

export interface KeyProblem {
  /** Key of the `documentEditor` namespace. */
  code: string
  values?: Record<string, string>
}

/** Checks a new name for the field at `path`: not empty, not already in its parent. */
export function keyProblem(
  document: unknown,
  path: DocumentPath,
  newKey: string
): KeyProblem | null {
  if (newKey === '') return { code: 'documentEditor:key.empty' }
  const oldKey = path[path.length - 1]
  if (newKey === oldKey) return null
  const parent = path.length <= 1 ? document : getAtPath(document, path.slice(0, -1))
  if (isPlainDocument(parent) && Object.prototype.hasOwnProperty.call(parent, newKey)) {
    return { code: 'documentEditor:key.duplicate', values: { key: newKey } }
  }
  return null
}

/** Moves the ids under `from` to under `to` (expanded rows after a rename). */
export function movePrefix(
  ids: ReadonlySet<string>,
  from: DocumentPath,
  to: DocumentPath
): Set<string> {
  const next = new Set<string>()
  for (const id of ids) {
    const path = pathFromId(id)
    next.add(isPathPrefix(from, path) ? pathId([...to, ...path.slice(from.length)]) : id)
  }
  return next
}

/** Removes the entries at or under `path` (errors of a removed or renamed field). */
export function dropPrefix<V>(map: ReadonlyMap<string, V>, path: DocumentPath): Map<string, V> {
  const next = new Map<string, V>()
  for (const [id, value] of map) {
    if (!isPathPrefix(path, pathFromId(id))) next.set(id, value)
  }
  return next
}

/** The footer: number of changes and the first type change, if any. */
export function summarize(changes: readonly DocumentChange[]): {
  count: number
  typeChange: DocumentChange | null
} {
  return {
    count: changes.length,
    typeChange: changes.find((change) => change.kind === 'type' && change.path.length > 0) ?? null
  }
}

/** BSON size of the document, or null when it cannot be serialised. */
export function bsonSize(document: Record<string, unknown>): number | null {
  try {
    return calculateObjectSize(document)
  } catch {
    return null
  }
}

/** True when an existing document's `_id` was changed or removed (refused in *Edit*). */
export function idChanged(
  original: Record<string, unknown>,
  edited: Record<string, unknown>
): boolean {
  const had = Object.prototype.hasOwnProperty.call(original, '_id')
  const has = Object.prototype.hasOwnProperty.call(edited, '_id')
  if (had !== has) return true
  return had && !sameValue(original._id, edited._id)
}

/** The *Save document* button. */
export function canSave(state: {
  mode: DocumentEditorMode
  changeCount: number
  problemCount: number
  busy: boolean
}): boolean {
  return state.mode !== 'view' && !state.busy && state.problemCount === 0 && state.changeCount > 0
}
