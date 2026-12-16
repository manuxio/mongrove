/**
 * Per-tab state of a GridFS tab (features/gridfs.md): the search as typed and as applied,
 * sort, page, the file shown in the detail panel and the checked files. Pure functions,
 * unit-tested; the store keeps one state per tab id.
 */
import { toIpc, type JsonValue } from '@shared/bson-serialize'
import {
  GRIDFS_FILENAME_MODES,
  GRIDFS_SORT_FIELDS,
  GRIDFS_UPLOADED_WITHIN_DAYS,
  type GridFsFilter,
  type GridFsSort,
  type GridFsSortField
} from '@shared/types/gridfs'
import { PAGE_SIZES } from '@shared/types/settings'

export const DEFAULT_GRIDFS_PAGE_SIZE = 50
/** Default order: newest upload first. */
export const DEFAULT_GRIDFS_SORT: GridFsSort = { field: 'uploadDate', direction: -1 }
export const EMPTY_GRIDFS_FILTER: GridFsFilter = {
  filename: '',
  filenameMode: 'contains',
  query: '',
  uploadedWithinDays: null
}
/** Longest search text kept in a snapshot (defensive bound). */
const MAX_TEXT = 10_000

export interface GridFsTabState {
  /** The search fields as typed. */
  draft: GridFsFilter
  /** The search in effect (applied by Search / Enter). */
  filter: GridFsFilter
  sort: GridFsSort
  /** 0-based page. */
  page: number
  pageSize: number
  /** Key (`fileKey`) of the file shown in the detail panel. */
  focusedKey: string | null
  /** Keys of the checked files of the page. */
  checked: readonly string[]
  /** Increased to load the list again with the same search (Refresh, after a change). */
  reload: number
}

export function createGridFsTabState(pageSize = DEFAULT_GRIDFS_PAGE_SIZE): GridFsTabState {
  return {
    draft: EMPTY_GRIDFS_FILTER,
    filter: EMPTY_GRIDFS_FILTER,
    sort: DEFAULT_GRIDFS_SORT,
    page: 0,
    pageSize,
    focusedKey: null,
    checked: [],
    reload: 0
  }
}

/** A stable key of a file `_id` (any BSON type): its canonical EJSON text. */
export function fileKey(id: unknown): string {
  return JSON.stringify(toIpc(id))
}

/** Applies the typed search: first page, selection cleared. */
export function applySearch(state: GridFsTabState): GridFsTabState {
  return { ...state, filter: state.draft, page: 0, checked: [], reload: state.reload + 1 }
}

/** Click on a column header: sort by it, or reverse the order when it already is. */
export function toggleSort(state: GridFsTabState, field: GridFsSortField): GridFsTabState {
  const sort: GridFsSort =
    state.sort.field === field
      ? { field, direction: state.sort.direction === 1 ? -1 : 1 }
      : { field, direction: field === 'uploadDate' || field === 'length' ? -1 : 1 }
  return { ...state, sort, page: 0, checked: [] }
}

export function goToPage(state: GridFsTabState, page: number): GridFsTabState {
  return page === state.page || page < 0 ? state : { ...state, page, checked: [] }
}

export function setPageSize(state: GridFsTabState, pageSize: number): GridFsTabState {
  return pageSize === state.pageSize ? state : { ...state, pageSize, page: 0, checked: [] }
}

export function reloadList(state: GridFsTabState): GridFsTabState {
  return { ...state, reload: state.reload + 1 }
}

/**
 * Click on a row (Ctrl/Cmd toggles it in the selection, Shift selects the range from the
 * focused row). `pageKeys` are the keys of the page, in order.
 */
export function clickRow(
  state: GridFsTabState,
  key: string,
  pageKeys: readonly string[],
  modifiers: { toggle: boolean; range: boolean }
): GridFsTabState {
  if (modifiers.range && state.focusedKey !== null) {
    const from = pageKeys.indexOf(state.focusedKey)
    const to = pageKeys.indexOf(key)
    if (from !== -1 && to !== -1) {
      const range = pageKeys.slice(Math.min(from, to), Math.max(from, to) + 1)
      return { ...state, checked: range }
    }
  }
  if (modifiers.toggle) {
    return { ...state, focusedKey: key, checked: toggled(state.checked, key, pageKeys) }
  }
  return { ...state, focusedKey: key, checked: [key] }
}

/** The checkbox of a row. */
export function toggleChecked(
  state: GridFsTabState,
  key: string,
  pageKeys: readonly string[]
): GridFsTabState {
  return { ...state, checked: toggled(state.checked, key, pageKeys) }
}

/** The header checkbox: every file of the page, or none. */
export function toggleAllChecked(
  state: GridFsTabState,
  pageKeys: readonly string[]
): GridFsTabState {
  const all = pageKeys.length > 0 && pageKeys.every((k) => state.checked.includes(k))
  return { ...state, checked: all ? [] : [...pageKeys] }
}

/** `checked` with `key` added or removed, in page order. */
function toggled(checked: readonly string[], key: string, pageKeys: readonly string[]): string[] {
  const next = new Set(checked)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return pageKeys.filter((k) => next.has(k))
}

/** Drops checked keys and the focused key that are not on the page any more. */
export function keepOnPage(state: GridFsTabState, pageKeys: readonly string[]): GridFsTabState {
  const checked = state.checked.filter((k) => pageKeys.includes(k))
  const focusedKey =
    state.focusedKey !== null && pageKeys.includes(state.focusedKey) ? state.focusedKey : null
  if (checked.length === state.checked.length && focusedKey === state.focusedKey) return state
  return { ...state, checked, focusedKey }
}

/** What a snapshot keeps: the search, sort and page size (not the page nor the selection). */
export function toGridFsTabSnapshot(state: GridFsTabState): JsonValue {
  return {
    filter: { ...state.draft },
    sort: { ...state.sort },
    pageSize: state.pageSize
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_TEXT ? value : ''
}

function parseFilter(value: unknown): GridFsFilter {
  if (!isRecord(value)) return EMPTY_GRIDFS_FILTER
  const mode = GRIDFS_FILENAME_MODES.find((m) => m === value['filenameMode']) ?? 'contains'
  const days = GRIDFS_UPLOADED_WITHIN_DAYS.find((d) => d === value['uploadedWithinDays']) ?? null
  return {
    filename: text(value['filename']),
    filenameMode: mode,
    query: text(value['query']),
    uploadedWithinDays: days
  }
}

function parseSort(value: unknown): GridFsSort {
  if (!isRecord(value)) return DEFAULT_GRIDFS_SORT
  const field = GRIDFS_SORT_FIELDS.find((f) => f === value['field'])
  const direction =
    value['direction'] === 1 || value['direction'] === -1 ? value['direction'] : null
  return field && direction ? { field, direction } : DEFAULT_GRIDFS_SORT
}

/** A (possibly invalid) snapshot back to a state; the search is applied at once. */
export function fromGridFsTabSnapshot(value: unknown): GridFsTabState {
  const base = createGridFsTabState()
  if (!isRecord(value)) return base
  const filter = parseFilter(value['filter'])
  const pageSize = PAGE_SIZES.find((size) => size === value['pageSize']) ?? base.pageSize
  return { ...base, draft: filter, filter, sort: parseSort(value['sort']), pageSize }
}
