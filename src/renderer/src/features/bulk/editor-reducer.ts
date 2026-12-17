/**
 * State of the bulk change editor (features/bulk-changes.md): pure, so it is unit-tested
 * without React. Row ids come in the actions (the component draws them), so the reducer
 * stays deterministic.
 */
import {
  compileChanges,
  newRow,
  rowsFromUpdate,
  type ChangeOp,
  type ChangeRow,
  type CompileResult,
  type NotRepresentable
} from '@shared/bulk/builder'
import { parseUpdateText, type UpdateParseResult } from '@shared/bulk/parse-update'
import { formatShellValue } from '@shared/query/shell-format'
import {
  DEFAULT_BULK_BATCH_SIZE,
  MAX_BULK_BATCH_SIZE,
  MIN_BULK_BATCH_SIZE,
  type BulkKind,
  type BulkSampleOrder
} from '@shared/types/bulk'
import type { BulkScope } from './bulk-store'

export type EditorMode = 'builder' | 'code'

export interface EditorState {
  kind: BulkKind
  scope: BulkScope
  /** The tab's Query text (the filter of the `filter` scope). */
  queryFilter: string
  /** `{ _id: { $in: […] } }` of the tab's selection; null without a selection. */
  selectionFilter: string | null
  /** The filter as edited. */
  filter: string
  mode: EditorMode
  rows: ChangeRow[]
  /** Code mode text (update document or pipeline). */
  code: string
  /** Why the last switch to the builder was refused. */
  modeNote: NotRepresentable | null
  sampleOrder: BulkSampleOrder
  backup: boolean
  batched: boolean
  batchSize: string
  typed: string
}

export type EditorAction =
  | { type: 'setFilter'; filter: string }
  | { type: 'setScope'; scope: BulkScope }
  | { type: 'setMode'; mode: EditorMode; newId: () => string }
  | { type: 'setCode'; code: string }
  | { type: 'addRow'; id: string; op?: ChangeOp; field?: string }
  | { type: 'removeRow'; id: string }
  | { type: 'moveRow'; id: string; by: -1 | 1 }
  | { type: 'updateRow'; id: string; update: (row: ChangeRow) => ChangeRow }
  | { type: 'setSampleOrder'; order: BulkSampleOrder }
  | { type: 'setBackup'; on: boolean }
  | { type: 'setBatched'; on: boolean }
  | { type: 'setBatchSize'; text: string }
  | { type: 'setTyped'; text: string }

export interface EditorInit {
  kind: BulkKind
  queryFilter: string
  /** `_id`s of the selected documents (decoded BSON values). */
  selection: readonly unknown[]
  scope: BulkScope
  /** Id of the first (empty) change row. */
  firstRowId: string
}

/** The filter of a selection: `{ _id: { $in: [ … ] } }` in shell syntax. */
export function selectionFilterText(ids: readonly unknown[]): string {
  return formatShellValue({ _id: { $in: [...ids] } })
}

export function initialEditorState(init: EditorInit): EditorState {
  const selectionFilter = init.selection.length > 0 ? selectionFilterText(init.selection) : null
  const scope = init.scope === 'selection' && selectionFilter !== null ? 'selection' : 'filter'
  return {
    kind: init.kind,
    scope,
    queryFilter: init.queryFilter,
    selectionFilter,
    filter: scope === 'selection' && selectionFilter !== null ? selectionFilter : init.queryFilter,
    mode: 'builder',
    rows: [newRow(init.firstRowId)],
    code: '',
    modeNote: null,
    sampleOrder: 'first',
    backup: false,
    batched: false,
    batchSize: String(DEFAULT_BULK_BATCH_SIZE),
    typed: ''
  }
}

function moveRow(rows: ChangeRow[], id: string, by: -1 | 1): ChangeRow[] {
  const index = rows.findIndex((row) => row.id === id)
  const target = index + by
  if (index < 0 || target < 0 || target >= rows.length) return rows
  const next = [...rows]
  const [moved] = next.splice(index, 1)
  if (moved) next.splice(target, 0, moved)
  return next
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'setFilter':
      return { ...state, filter: action.filter }
    case 'setScope': {
      if (action.scope === state.scope) return state
      if (action.scope === 'selection') {
        if (state.selectionFilter === null) return state
        // Keep what was typed for the query filter, to come back to it.
        return {
          ...state,
          scope: 'selection',
          queryFilter: state.filter,
          filter: state.selectionFilter
        }
      }
      return { ...state, scope: 'filter', filter: state.queryFilter }
    }
    case 'setMode': {
      if (action.mode === state.mode) return state
      if (action.mode === 'code') {
        const compiled = compileChanges(state.rows)
        return {
          ...state,
          mode: 'code',
          modeNote: null,
          code: compiled.ok ? compiled.update.text : state.code
        }
      }
      if (state.code.trim() === '') return { ...state, mode: 'builder', modeNote: null }
      const parsed = parseUpdateText(state.code)
      if (!parsed.ok) {
        return { ...state, modeNote: { code: 'bulk:builder.notRepresentable.invalid' } }
      }
      const rows = rowsFromUpdate(parsed.update, action.newId)
      if (!rows.ok) return { ...state, modeNote: rows.reason }
      return { ...state, mode: 'builder', modeNote: null, rows: rows.rows }
    }
    case 'setCode':
      return { ...state, code: action.code, modeNote: null }
    case 'addRow':
      return { ...state, rows: [...state.rows, newRow(action.id, action.op, action.field)] }
    case 'removeRow':
      return { ...state, rows: state.rows.filter((row) => row.id !== action.id) }
    case 'moveRow':
      return { ...state, rows: moveRow(state.rows, action.id, action.by) }
    case 'updateRow':
      return {
        ...state,
        rows: state.rows.map((row) => (row.id === action.id ? action.update(row) : row))
      }
    case 'setSampleOrder':
      return { ...state, sampleOrder: action.order }
    case 'setBackup':
      return { ...state, backup: action.on }
    case 'setBatched':
      return { ...state, batched: action.on }
    case 'setBatchSize':
      return { ...state, batchSize: action.text }
    case 'setTyped':
      return { ...state, typed: action.text }
  }
}

/** The change as it will run: the builder's compilation or the parsed code. */
export type ChangeResult =
  | { ok: true; text: string; kind: 'operators' | 'pipeline' }
  | { ok: false; builder: CompileResult | null; code: UpdateParseResult | null }

export function currentChange(state: EditorState): ChangeResult {
  if (state.mode === 'builder') {
    const compiled = compileChanges(state.rows)
    return compiled.ok
      ? { ok: true, text: compiled.update.text, kind: compiled.update.kind }
      : { ok: false, builder: compiled, code: null }
  }
  const parsed = parseUpdateText(state.code)
  return parsed.ok
    ? { ok: true, text: state.code, kind: parsed.update.kind }
    : { ok: false, builder: null, code: parsed }
}

/** The batch size, or null when the text is not an accepted size. */
export function batchSizeOf(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  return n >= MIN_BULK_BATCH_SIZE && n <= MAX_BULK_BATCH_SIZE ? n : null
}

/**
 * Paths whose values are computed from the document (templates, expressions): the preview
 * warns when they come out null or missing.
 */
export function computedPaths(state: EditorState): string[] {
  if (state.kind !== 'update') return []
  if (state.mode === 'builder') {
    return state.rows.filter((row) => row.op === 'compute').map((row) => row.field.trim())
  }
  const parsed = parseUpdateText(state.code)
  if (!parsed.ok || parsed.update.kind !== 'pipeline') return []
  const paths: string[] = []
  for (const stage of parsed.update.value) {
    const body = stage['$set'] ?? stage['$addFields']
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      for (const [path, expression] of Object.entries(body)) {
        // Literal values are not computed.
        const literal =
          typeof expression === 'object' && expression !== null && '$literal' in expression
        if (!literal) paths.push(path)
      }
    }
  }
  return paths
}

/** The rows without their ids (drawn by the component), to compare what they describe. */
function rowsContent(rows: readonly ChangeRow[]): string {
  return JSON.stringify(rows.map(({ id: _id, ...content }) => content))
}

/**
 * True when the user typed or changed something since the editor opened (filter, scope,
 * changes, code, run options, typed name): closing it then asks to discard. The sample
 * order and the Builder | Code switch are views, not input.
 */
export function hasUnsavedInput(initial: EditorState, current: EditorState): boolean {
  return (
    current.filter !== initial.filter ||
    current.scope !== initial.scope ||
    current.code !== initial.code ||
    current.backup !== initial.backup ||
    current.batched !== initial.batched ||
    current.batchSize !== initial.batchSize ||
    current.typed !== initial.typed ||
    rowsContent(current.rows) !== rowsContent(initial.rows)
  )
}
