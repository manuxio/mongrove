/**
 * Flat row model for the tree view: the visible rows of a forest of values, given the set of
 * expanded row ids. Only expanded containers are walked, so the cost is proportional to the
 * visible rows (fine for thousands of documents with nested fields).
 */
import {
  bsonTypeOf,
  compactValue,
  isContainerType,
  isPlainObject,
  type BsonType
} from './bson-types'

/** A top-level entry of the tree (a document, or the raw explain output). */
export interface TreeRoot {
  /** Text in the Key column, e.g. `(1) { _id: … }`. */
  label: string
  value: unknown
  /** Type shown for the root; defaults to `document` for objects. */
  type?: BsonType
}

export interface TreeRow {
  /** Stable id: root index, then the path keys, separated by `PATH_SEPARATOR`. */
  id: string
  parentId: string | null
  rootIndex: number
  depth: number
  /** Field name, array index (as text) or root label. */
  key: string
  isRoot: boolean
  /** True when `key` is an array index. */
  isIndex: boolean
  value: unknown
  type: BsonType
  expandable: boolean
  /** Path of field names from the root document (empty for roots), e.g. ['caller', 'number']. */
  path: readonly string[]
}

export const PATH_SEPARATOR = '\u001f'

const MAX_ID_LABEL = 40

/**
 * Root label of a document: `(n) { _id: … }` with its 1-based number in the result
 * (mockup 01). This is data syntax, not interface text.
 */
export function documentLabel(document: unknown, number: number): string {
  if (!isPlainObject(document) || !('_id' in document)) return `(${number})`
  const id = document['_id']
  const type = bsonTypeOf(id)
  let text = isContainerType(type) ? '…' : compactValue(id, type)
  if (text.length > MAX_ID_LABEL) text = `${text.slice(0, MAX_ID_LABEL)}…`
  return `(${number}) { _id: ${text} }`
}

/** Tree roots for a page of documents; `firstNumber` is the 1-based number of the first. */
export function documentRoots(documents: readonly unknown[], firstNumber: number): TreeRoot[] {
  return documents.map((document, index) => ({
    label: documentLabel(document, firstNumber + index),
    value: document
  }))
}

export function rootRowId(rootIndex: number): string {
  return String(rootIndex)
}

export function childRowId(parentId: string, key: string): string {
  return `${parentId}${PATH_SEPARATOR}${key}`
}

function rootType(root: TreeRoot): BsonType {
  if (root.type) return root.type
  const type = bsonTypeOf(root.value)
  return type === 'object' ? 'document' : type
}

/** Children of a container as `[key, value, isIndex]` triples, in document order. */
export function childEntries(value: unknown): [string, unknown, boolean][] {
  if (Array.isArray(value)) return value.map((item, index) => [String(index), item, true])
  if (value !== null && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, v, false])
  }
  return []
}

/** Visible rows, depth-first, given the expanded ids. */
export function flattenTree(roots: readonly TreeRoot[], expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = []

  const visit = (row: TreeRow): void => {
    rows.push(row)
    if (!row.expandable || !expanded.has(row.id)) return
    for (const [key, value, isIndex] of childEntries(row.value)) {
      const type = bsonTypeOf(value)
      visit({
        id: childRowId(row.id, key),
        parentId: row.id,
        rootIndex: row.rootIndex,
        depth: row.depth + 1,
        key,
        isRoot: false,
        isIndex,
        value,
        type,
        expandable: isContainerType(type),
        path: [...row.path, key]
      })
    }
  }

  roots.forEach((root, rootIndex) => {
    const type = rootType(root)
    visit({
      id: rootRowId(rootIndex),
      parentId: null,
      rootIndex,
      depth: 0,
      key: root.label,
      isRoot: true,
      isIndex: false,
      value: root.value,
      type,
      expandable: isContainerType(type),
      path: []
    })
  })
  return rows
}

export function toggleExpanded(expanded: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(expanded)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export type TreeKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

export interface TreeNavState {
  selectedId: string | null
  expanded: ReadonlySet<string>
}

const TREE_KEYS: readonly string[] = [
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End'
]

export function isTreeKey(key: string): key is TreeKey {
  return TREE_KEYS.includes(key)
}

/**
 * Keyboard navigation (WAI-ARIA tree pattern): ↑/↓ move, → expands (or moves to the first
 * child), ← collapses (or moves to the parent), Home/End jump to the first/last row.
 */
export function navigateTree(
  rows: readonly TreeRow[],
  state: TreeNavState,
  key: TreeKey
): TreeNavState {
  if (rows.length === 0) return state
  const index = state.selectedId === null ? -1 : rows.findIndex((r) => r.id === state.selectedId)
  const current = index >= 0 ? rows[index] : undefined
  const select = (row: TreeRow | undefined): TreeNavState =>
    row ? { ...state, selectedId: row.id } : state

  switch (key) {
    case 'Home':
      return select(rows[0])
    case 'End':
      return select(rows[rows.length - 1])
    case 'ArrowDown':
      return select(current ? rows[Math.min(index + 1, rows.length - 1)] : rows[0])
    case 'ArrowUp':
      return select(current ? rows[Math.max(index - 1, 0)] : rows[0])
    case 'ArrowRight':
      if (!current) return select(rows[0])
      if (!current.expandable) return state
      if (!state.expanded.has(current.id)) {
        return { ...state, expanded: toggleExpanded(state.expanded, current.id) }
      }
      return rows[index + 1]?.parentId === current.id ? select(rows[index + 1]) : state
    case 'ArrowLeft':
      if (!current) return select(rows[0])
      if (current.expandable && state.expanded.has(current.id)) {
        return { ...state, expanded: toggleExpanded(state.expanded, current.id) }
      }
      return current.parentId === null ? state : select(rows.find((r) => r.id === current.parentId))
  }
}
