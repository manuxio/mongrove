/**
 * Keyboard navigation between inline edits (features/document-editing.md, *Inline editing*):
 * Tab / Shift+Tab move to the next / previous value of the same document, ↓ / ↑ to the next /
 * previous row keeping the kind of edit. Pure, so it is unit-tested directly.
 */
import { editableTypeOf, isContainer } from '@shared/documents/typed-values'
import { renameBlock } from '../documents/rename'
import { fieldValue } from './table-model'
import { childRowId, PATH_SEPARATOR, type TreeRow } from './tree-model'

/** Where an inline edit moves after it is applied: Tab, Shift+Tab, ↓, ↑. */
export type EditNavigation = 'next' | 'previous' | 'down' | 'up'

export function isEditNavigation(how: string): how is EditNavigation {
  return how === 'next' || how === 'previous' || how === 'down' || how === 'up'
}

/** Forward for Tab and ↓, backward for Shift+Tab and ↑. */
export function isForward(how: EditNavigation): boolean {
  return how === 'next' || how === 'down'
}

/** A value that can be edited in place (not a container, not an odd type). */
export type CanEditValue = (value: unknown) => boolean

/** The views' `CanEditValue`: a value with an editable type other than Object and Array. */
export function inlineEditable(value: unknown): boolean {
  const type = editableTypeOf(value)
  return type !== null && !isContainer(type)
}

function isDocumentId(path: readonly string[]): boolean {
  return path.length === 1 && path[0] === '_id'
}

/** A tree row whose value can be edited in place (not a root, not the document's `_id`). */
export function canEditTreeValue(row: TreeRow, canEdit: CanEditValue): boolean {
  return !row.isRoot && !isDocumentId(row.path) && canEdit(row.value)
}

/** A tree row whose key can be renamed in place. */
export function canRenameTreeKey(row: TreeRow): boolean {
  return !row.isRoot && renameBlock(row.path, row.isIndex) === null
}

function isDescendant(id: string, ancestorId: string): boolean {
  return id.startsWith(`${ancestorId}${PATH_SEPARATOR}`)
}

interface TreeSearch {
  forward: boolean
  /** Stay in the document of the starting row (Tab); ↓ / ↑ cross documents. */
  sameDocument: boolean
  /** Skip the descendants of the starting row (it was renamed: their ids change). */
  skipDescendants?: boolean
  accept: (row: TreeRow) => boolean
}

/** Id of the first visible row after (or before) `fromId` that `accept`s, or null. */
function findTreeRow(rows: readonly TreeRow[], fromId: string, search: TreeSearch): string | null {
  const start = rows.findIndex((row) => row.id === fromId)
  const from = rows[start]
  if (!from) return null
  const step = search.forward ? 1 : -1
  for (let i = start + step; i >= 0 && i < rows.length; i += step) {
    const row = rows[i]
    if (!row) break
    if (search.sameDocument && row.rootIndex !== from.rootIndex) break
    if (search.skipDescendants && isDescendant(row.id, fromId)) continue
    if (search.accept(row)) return row.id
  }
  return null
}

/**
 * Row whose value is edited next, after the value of `fromId` was edited (and applied):
 * Tab / Shift+Tab stay in the same document, ↓ / ↑ go on to the next documents. Collapsed
 * containers are skipped, expanded ones are entered (their children are visible rows).
 */
export function treeValueTarget(
  rows: readonly TreeRow[],
  fromId: string,
  how: EditNavigation,
  canEdit: CanEditValue
): string | null {
  return findTreeRow(rows, fromId, {
    forward: isForward(how),
    sameDocument: how === 'next' || how === 'previous',
    accept: (row) => canEditTreeValue(row, canEdit)
  })
}

/** Id of a row after its key was renamed (it keeps its position). */
export function renamedRowId(row: TreeRow, newKey: string): string {
  return row.parentId === null ? row.id : childRowId(row.parentId, newKey)
}

export type TreeEditTarget = { id: string; mode: 'value' | 'key' } | null

/**
 * What is edited after the key of `row` was edited: Tab edits the same row's value (or the
 * next value of the document when it cannot be edited in place), Shift+Tab the previous
 * value; ↓ / ↑ the next / previous key that can be renamed. `newKey` is the applied name
 * (null when unchanged).
 */
export function treeKeyTarget(
  rows: readonly TreeRow[],
  row: TreeRow,
  newKey: string | null,
  how: EditNavigation,
  canEdit: CanEditValue
): TreeEditTarget {
  const renamed = newKey !== null && newKey !== row.key
  const ownId = renamed ? renamedRowId(row, newKey) : row.id
  const found = (id: string | null, mode: 'value' | 'key'): TreeEditTarget =>
    id === null ? null : { id, mode }
  if (how === 'next') {
    if (canEditTreeValue(row, canEdit)) return { id: ownId, mode: 'value' }
    const id = findTreeRow(rows, row.id, {
      forward: true,
      sameDocument: true,
      skipDescendants: renamed,
      accept: (candidate) => canEditTreeValue(candidate, canEdit)
    })
    return found(id, 'value')
  }
  if (how === 'previous') return found(treeValueTarget(rows, row.id, how, canEdit), 'value')
  const id = findTreeRow(rows, row.id, {
    forward: how === 'down',
    sameDocument: false,
    skipDescendants: renamed,
    accept: canRenameTreeKey
  })
  return found(id, 'key')
}

/**
 * Field whose value is edited after Tab / Shift+Tab in a table row: the next / previous
 * column the document has, other than `_id`, whose value can be edited in place.
 */
export function tableFieldTarget(
  document: unknown,
  columns: readonly string[],
  fromField: string,
  forward: boolean,
  canEdit: CanEditValue
): string | null {
  const start = columns.indexOf(fromField)
  if (start < 0) return null
  const step = forward ? 1 : -1
  for (let i = start + step; i >= 0 && i < columns.length; i += step) {
    const field = columns[i]
    if (field === undefined || field === '_id') continue
    const found = fieldValue(document, field)
    if (found.present && canEdit(found.value)) return field
  }
  return null
}

/**
 * Document (index in the page) edited after ↓ / ↑ in the table: the next / previous one
 * whose `field` can be edited the same way (its value in place, or renamed). Never `_id`.
 */
export function tableRowTarget(
  documents: readonly unknown[],
  fromIndex: number,
  field: string,
  forward: boolean,
  mode: 'value' | 'key',
  canEdit: CanEditValue
): number | null {
  if (field === '_id') return null
  const step = forward ? 1 : -1
  for (let i = fromIndex + step; i >= 0 && i < documents.length; i += step) {
    const found = fieldValue(documents[i], field)
    if (found.present && (mode === 'key' || canEdit(found.value))) return i
  }
  return null
}

/** True when two lists of tree roots show the same documents (labels carry number and _id). */
export function sameRootLabels(
  a: readonly { label: string }[],
  b: readonly { label: string }[]
): boolean {
  return a.length === b.length && a.every((root, i) => root.label === b[i]?.label)
}
