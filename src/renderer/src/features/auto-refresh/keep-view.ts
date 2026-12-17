/**
 * What an auto-refresh keeps when the same page is read again (features/auto-refresh.md):
 * expanded tree nodes and the selection follow their documents (matched by `_id`) to their
 * new position; documents no longer there drop out. Pure, unit-tested.
 */
import type { DocumentSelection } from '../documents/selection'
import { documentKey } from '../documents/pending-changes'
import { PATH_SEPARATOR } from '../results/tree-model'
import type { TreeUiState } from '../query/state'

/** New index of each old document still in the page (by `_id`, else by position). */
export function indexMap(
  previous: readonly unknown[],
  next: readonly unknown[]
): Map<number, number> {
  const positions = new Map<string, number>()
  next.forEach((document, index) => {
    const key = documentKey(document, index)
    if (!positions.has(key)) positions.set(key, index)
  })
  const map = new Map<number, number>()
  previous.forEach((document, index) => {
    const found = positions.get(documentKey(document, index))
    if (found !== undefined) map.set(index, found)
  })
  return map
}

/** A tree row id with its root index moved, or null when its document is gone. */
function remapRowId(id: string, map: ReadonlyMap<number, number>): string | null {
  const cut = id.indexOf(PATH_SEPARATOR)
  const root = cut === -1 ? id : id.slice(0, cut)
  const index = Number(root)
  if (!Number.isInteger(index)) return null
  const moved = map.get(index)
  if (moved === undefined) return null
  return cut === -1 ? String(moved) : `${moved}${id.slice(cut)}`
}

export function remapTree(tree: TreeUiState, map: ReadonlyMap<number, number>): TreeUiState {
  const expanded = new Set<string>()
  for (const id of tree.expanded) {
    const moved = remapRowId(id, map)
    if (moved !== null) expanded.add(moved)
  }
  const selectedId = tree.selectedId === null ? null : remapRowId(tree.selectedId, map)
  return { expanded, selectedId }
}

export function remapSelection(
  selection: DocumentSelection,
  map: ReadonlyMap<number, number>
): DocumentSelection {
  const selected = new Set<number>()
  for (const index of selection.selected) {
    const moved = map.get(index)
    if (moved !== undefined) selected.add(moved)
  }
  const anchor = selection.anchor === null ? null : (map.get(selection.anchor) ?? null)
  return { selected, anchor }
}
