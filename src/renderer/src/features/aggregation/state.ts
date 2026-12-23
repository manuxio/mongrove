/**
 * Per-tab state of the aggregation editor and its pure reducers (PROJECT.md §5,
 * `features/aggregation-editor.md`). The Zustand store in `store.ts` keeps one
 * `AggregationTabState` per tab id; this module has no React or IPC code, so it is
 * unit-tested directly.
 *
 * Like the query tab, every operation carries the id chosen when it started: a response
 * whose id is not the current one belongs to a superseded call and is ignored.
 */
import type { LoadedPart } from '../results/read-page'
import { isWriteOperator, stageTemplate } from '@shared/aggregation/operators'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import {
  DEFAULT_AGGREGATION_OPTIONS,
  MAX_PIPELINE_STAGES,
  PREVIEW_SIZES,
  type AggregationOptionsText,
  type PipelineStageText
} from '@shared/types/aggregation'
import type { SavedPipelineStage } from '@shared/types/library'
import type { ExplainPlan } from '@shared/types/explain'
import type { ExplainSummary } from '@shared/types/query'
import { indexMap, remapTree } from '../auto-refresh/keep-view'
import { parseAutoRefreshSetting, type AutoRefreshSetting } from '../auto-refresh/setting'
import { DEFAULT_EXPLAIN_DISPLAY, type ExplainDisplay } from '../explain/display'
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  type OperationError,
  type OperationStatus,
  type TreeUiState,
  type ViewMode
} from '../query/state'
import { createChartSettings, normalizeChartSettings, type ChartSettings } from '../charts/settings'

export type ResultTab = 'result' | 'chart' | 'code' | 'explain'
export type PreviewSide = 'input' | 'output'
export type AggregationOperationKind = 'run' | 'count' | 'explain' | 'preview'

export const DEFAULT_PREVIEW_SIZE = 3

/** One stage in the editor. `id` is local to the tab (selection, drag and drop). */
export interface StageState {
  id: string
  operator: string
  body: string
  enabled: boolean
  /** The user's label ("Rename stage"); empty = none. */
  name: string
}

interface OperationBase {
  status: OperationStatus
  operationId: string | null
  error: OperationError | null
}

export interface RunRequestInfo {
  stages: PipelineStageText[]
  page: number
  pageSize: number
  /** A run ending with $out / $merge (no documents, a write outcome). */
  write: boolean
  /** An auto-refresh run: the shown result stays on screen (features/auto-refresh.md). */
  silent?: boolean
  /** Goes on with the shown page ("Download more"): the loaded documents stay. */
  resume?: boolean
}

export interface RunResult extends LoadedPart {
  documents: unknown[]
  firstIndex: number
  hasMore: boolean
  durationMs: number
  stages: PipelineStageText[]
  page: number
  pageSize: number
  /** Read by auto-refresh: the view (tree, table cells) is kept. */
  silent?: boolean
}

export interface WriteResult {
  /** `database.collection` written to. */
  target: string
  durationMs: number
}

export interface RunState extends OperationBase {
  request: RunRequestInfo | null
  /** Last successful page; kept while another page loads. */
  result: RunResult | null
  /** "Stop here" was chosen for the shown partial page. */
  partialDismissed?: boolean
  /** Outcome of the last $out / $merge run. */
  written: WriteResult | null
}

export interface CountState extends OperationBase {
  stages: PipelineStageText[] | null
  value: number | null
}

export interface ExplainResult {
  summary: ExplainSummary
  /** Visual plan (features/visual-explain.md). */
  plan: ExplainPlan
  /** Decoded raw explain output. */
  raw: unknown
}

export interface ExplainState extends OperationBase {
  stages: PipelineStageText[] | null
  result: ExplainResult | null
}

export interface PreviewState extends OperationBase {
  /** What the preview shows (`previewKey`), null before the first one. */
  key: string | null
  documents: unknown[] | null
  durationMs: number | null
}

export interface AggregationTabState {
  stages: StageState[]
  selectedStageId: string | null
  /** null = the connection's read preference. */
  readPreference: ReadPreferenceMode | null
  /** Timeout in ms as typed; empty = connection default. */
  timeoutMs: string
  /** Options panel (allowDiskUse, collation, hint, let, bypassDocumentValidation). */
  options: AggregationOptionsText
  previewSize: number
  previewSide: PreviewSide
  pageSize: number
  viewMode: ViewMode
  resultTab: ResultTab
  /** Chart view settings (features/query-charts.md), kept with the tab. */
  chart: ChartSettings
  run: RunState
  count: CountState
  explain: ExplainState
  /** Plan / raw view and verbosity of the Explain view (not saved in snapshots). */
  explainDisplay: ExplainDisplay
  preview: PreviewState
  tree: TreeUiState
  /** Auto-refresh interval (features/auto-refresh.md); whether it runs is not kept here. */
  autoRefresh: AutoRefreshSetting | null
  /** Run once when first shown (reopened from the history). Never saved in snapshots. */
  autoRun?: boolean
}

const IDLE: OperationBase = { status: 'idle', operationId: null, error: null }

export interface AggregationTabDefaults {
  pageSize?: number
  viewMode?: ViewMode
}

export function createAggregationTabState(
  defaults: AggregationTabDefaults = {}
): AggregationTabState {
  return {
    stages: [],
    selectedStageId: null,
    readPreference: null,
    timeoutMs: '',
    options: { ...DEFAULT_AGGREGATION_OPTIONS },
    previewSize: DEFAULT_PREVIEW_SIZE,
    previewSide: 'output',
    pageSize: defaults.pageSize ?? DEFAULT_PAGE_SIZE,
    viewMode: defaults.viewMode ?? 'tree',
    resultTab: 'result',
    chart: createChartSettings(),
    run: { ...IDLE, request: null, result: null, written: null },
    count: { ...IDLE, stages: null, value: null },
    explain: { ...IDLE, stages: null, result: null },
    explainDisplay: DEFAULT_EXPLAIN_DISPLAY,
    preview: { ...IDLE, key: null, documents: null, durationMs: null },
    tree: { expanded: new Set(), selectedId: null },
    autoRefresh: null
  }
}

// ---------------------------------------------------------------------------------------------
// Stages

let stageCounter = 0

/** A tab-local stage id. */
export function newStageId(): string {
  stageCounter += 1
  return `stage-${Date.now().toString(36)}-${stageCounter}`
}

export function createStage(operator: string, body = stageTemplate(operator)): StageState {
  return { id: newStageId(), operator, body, enabled: true, name: '' }
}

/** Stages from texts (pasted, opened from a query or the history), all enabled. */
export function stagesFromTexts(texts: readonly PipelineStageText[]): StageState[] {
  return texts.map((text) => createStage(text.operator, text.body))
}

export function stagesFromSaved(saved: readonly SavedPipelineStage[]): StageState[] {
  return saved.map((stage) => ({ id: newStageId(), ...stage }))
}

export function stagesToSaved(stages: readonly StageState[]): SavedPipelineStage[] {
  return stages.map(({ operator, body, enabled, name }) => ({ operator, body, enabled, name }))
}

function toText(stage: StageState): PipelineStageText {
  return { operator: stage.operator, body: stage.body }
}

/** The stages a run sends: enabled ones, in order. */
export function enabledStages(stages: readonly StageState[]): PipelineStageText[] {
  return stages.filter((stage) => stage.enabled).map(toText)
}

/** True when the enabled pipeline ends with $out / $merge. */
export function endsWithWrite(stages: readonly PipelineStageText[]): boolean {
  const last = stages[stages.length - 1]
  return last !== undefined && isWriteOperator(last.operator)
}

export function sameStages(
  a: readonly PipelineStageText[] | null,
  b: readonly PipelineStageText[] | null
): boolean {
  if (a === null || b === null) return a === b
  return (
    a.length === b.length &&
    a.every((stage, i) => stage.operator === b[i]?.operator && stage.body === b[i]?.body)
  )
}

/**
 * What the per-stage preview of `stageId` runs: the enabled stages before it (input) or up to
 * and including it (output). `skipped` explains why no output is computed: the stage is
 * disabled (its output is its input) or writes ($out / $merge are never run in previews).
 */
export type PreviewPlan =
  { kind: 'run'; stages: PipelineStageText[] } | { kind: 'skipped'; reason: 'disabled' | 'write' }

export function previewPlan(
  stages: readonly StageState[],
  stageId: string,
  side: PreviewSide
): PreviewPlan | null {
  const index = stages.findIndex((stage) => stage.id === stageId)
  const stage = stages[index]
  if (!stage) return null
  const before = enabledStages(stages.slice(0, index))
  if (side === 'input') return { kind: 'run', stages: before }
  if (!stage.enabled) return { kind: 'skipped', reason: 'disabled' }
  if (isWriteOperator(stage.operator)) return { kind: 'skipped', reason: 'write' }
  return { kind: 'run', stages: [...before, toText(stage)] }
}

/** Identity of a preview: same stages, size and options → same documents. */
export function previewKey(
  stages: readonly PipelineStageText[],
  limit: number,
  options: {
    readPreference: ReadPreferenceMode | null
    timeoutMs: string
    options?: AggregationOptionsText
  }
): string {
  const { collation, hint, allowDiskUse } = options.options ?? DEFAULT_AGGREGATION_OPTIONS
  const variables = (options.options ?? DEFAULT_AGGREGATION_OPTIONS).let
  return JSON.stringify([
    stages,
    limit,
    options.readPreference,
    options.timeoutMs,
    allowDiskUse,
    collation,
    hint,
    variables
  ])
}

export function selectedStage(state: AggregationTabState): StageState | null {
  return state.stages.find((stage) => stage.id === state.selectedStageId) ?? null
}

export function addStage(
  state: AggregationTabState,
  stage: StageState,
  afterId?: string | null
): AggregationTabState {
  if (state.stages.length >= MAX_PIPELINE_STAGES) return state
  const index = afterId ? state.stages.findIndex((s) => s.id === afterId) : -1
  const stages = [...state.stages]
  stages.splice(index === -1 ? stages.length : index + 1, 0, stage)
  return { ...state, stages, selectedStageId: stage.id }
}

export function updateStage(
  state: AggregationTabState,
  id: string,
  patch: Partial<Omit<StageState, 'id'>>
): AggregationTabState {
  if (!state.stages.some((stage) => stage.id === id)) return state
  return {
    ...state,
    stages: state.stages.map((stage) => (stage.id === id ? { ...stage, ...patch } : stage))
  }
}

/** Changes the operator; the body becomes the new operator's template when it was untouched. */
export function changeOperator(
  state: AggregationTabState,
  id: string,
  operator: string
): AggregationTabState {
  const stage = state.stages.find((s) => s.id === id)
  if (!stage || stage.operator === operator) return state
  const untouched = stage.body.trim() === '' || stage.body === stageTemplate(stage.operator)
  return updateStage(
    state,
    id,
    untouched ? { operator, body: stageTemplate(operator) } : { operator }
  )
}

export function removeStage(state: AggregationTabState, id: string): AggregationTabState {
  const index = state.stages.findIndex((stage) => stage.id === id)
  if (index === -1) return state
  const stages = state.stages.filter((stage) => stage.id !== id)
  const selectedStageId =
    state.selectedStageId === id
      ? (stages[Math.min(index, stages.length - 1)]?.id ?? null)
      : state.selectedStageId
  return { ...state, stages, selectedStageId }
}

/** Moves a stage to `toIndex` (its index after the move). */
export function moveStage(
  state: AggregationTabState,
  id: string,
  toIndex: number
): AggregationTabState {
  const from = state.stages.findIndex((stage) => stage.id === id)
  const target = Math.max(0, Math.min(state.stages.length - 1, toIndex))
  if (from === -1 || from === target) return state
  const stages = [...state.stages]
  const [stage] = stages.splice(from, 1)
  if (!stage) return state
  stages.splice(target, 0, stage)
  return { ...state, stages }
}

/** Replaces the whole pipeline (paste, load, open from a query or the history). */
export function replaceStages(
  state: AggregationTabState,
  stages: StageState[]
): AggregationTabState {
  return { ...state, stages, selectedStageId: stages[0]?.id ?? null }
}

// ---------------------------------------------------------------------------------------------
// Operations

export function startRun(
  state: AggregationTabState,
  operationId: string,
  request: RunRequestInfo
): AggregationTabState {
  return {
    ...state,
    run: {
      ...state.run,
      status: 'running',
      operationId,
      error: null,
      request,
      partialDismissed: false
    }
  }
}

export function completeRun(
  state: AggregationTabState,
  operationId: string,
  result: RunResult
): AggregationTabState {
  if (state.run.operationId !== operationId || state.run.status !== 'running') return state
  const previous = state.run.result
  const samePage =
    sameStages(previous?.stages ?? null, result.stages) && result.page === previous?.page
  let tree = state.tree
  if (!samePage) {
    tree = {
      expanded: result.documents.length === 1 && !result.partial ? new Set(['0']) : new Set(),
      selectedId: null
    }
  } else if (result.silent && previous) {
    // Auto-refresh: expanded nodes follow their documents.
    tree = remapTree(state.tree, indexMap(previous.documents, result.documents))
  }
  return {
    ...state,
    // The selector shows `pageSize`: after a failed or stopped change it follows the result.
    pageSize: result.pageSize,
    // More groups follow: the operation goes on, with the loaded documents on screen.
    run: {
      ...state.run,
      status: result.loadingBy ? 'running' : 'done',
      error: null,
      result,
      written: null
    },
    tree
  }
}

/** True while a page on screen is still receiving documents. */
export function runLoadingMore({ run }: Pick<AggregationTabState, 'run'>): boolean {
  return (
    run.status === 'running' &&
    run.result !== null &&
    (run.request?.resume === true || run.result.loadingBy === run.operationId)
  )
}

export function completeWrite(
  state: AggregationTabState,
  operationId: string,
  written: WriteResult
): AggregationTabState {
  if (state.run.operationId !== operationId || state.run.status !== 'running') return state
  return { ...state, run: { ...state.run, status: 'done', error: null, result: null, written } }
}

export function startCount(
  state: AggregationTabState,
  operationId: string,
  stages: PipelineStageText[]
): AggregationTabState {
  return { ...state, count: { status: 'running', operationId, error: null, stages, value: null } }
}

export function completeCount(
  state: AggregationTabState,
  operationId: string,
  value: number
): AggregationTabState {
  if (state.count.operationId !== operationId || state.count.status !== 'running') return state
  return { ...state, count: { ...state.count, status: 'done', value } }
}

export function startExplain(
  state: AggregationTabState,
  operationId: string,
  stages: PipelineStageText[]
): AggregationTabState {
  return {
    ...state,
    explain: { status: 'running', operationId, error: null, stages, result: null }
  }
}

export function completeExplain(
  state: AggregationTabState,
  operationId: string,
  result: ExplainResult
): AggregationTabState {
  if (state.explain.operationId !== operationId || state.explain.status !== 'running') return state
  return { ...state, explain: { ...state.explain, status: 'done', result } }
}

export function startPreview(
  state: AggregationTabState,
  operationId: string,
  key: string
): AggregationTabState {
  return {
    ...state,
    preview: { ...state.preview, status: 'running', operationId, error: null, key }
  }
}

export function completePreview(
  state: AggregationTabState,
  operationId: string,
  documents: unknown[],
  durationMs: number
): AggregationTabState {
  if (state.preview.operationId !== operationId || state.preview.status !== 'running') {
    return state
  }
  return { ...state, preview: { ...state.preview, status: 'done', documents, durationMs } }
}

export function failOperation(
  state: AggregationTabState,
  kind: AggregationOperationKind,
  operationId: string,
  error: OperationError
): AggregationTabState {
  const current = state[kind]
  if (current.operationId !== operationId || current.status !== 'running') return state
  // A failed auto-refresh keeps the shown result (its status shows the error).
  if (kind === 'run' && state.run.request?.silent && state.run.result) {
    return { ...state, run: { ...state.run, status: 'done', error: null } }
  }
  return { ...state, [kind]: { ...current, status: 'error', error } }
}

/** True while an auto-refresh run reads the shown page again (no running state shown). */
export function silentRunRunning(state: AggregationTabState): boolean {
  return state.run.status === 'running' && state.run.request?.silent === true
}

export function cancelOperation(
  state: AggregationTabState,
  kind: AggregationOperationKind,
  operationId: string
): AggregationTabState {
  const current = state[kind]
  if (current.operationId !== operationId || current.status !== 'running') return state
  return { ...state, [kind]: { ...current, status: 'cancelled', error: null } }
}

export function runningOperations(
  state: AggregationTabState
): { kind: AggregationOperationKind; id: string }[] {
  const kinds: AggregationOperationKind[] = ['run', 'count', 'explain', 'preview']
  return kinds.flatMap((kind) => {
    const op = state[kind]
    return op.status === 'running' && op.operationId ? [{ kind, id: op.operationId }] : []
  })
}

/** Total of the shown result, when a count of the same pipeline is known. */
export function knownTotal(state: AggregationTabState): number | null {
  const shown = state.run.result?.stages ?? null
  if (state.count.status !== 'done' || state.count.value === null) return null
  return sameStages(state.count.stages, shown) ? state.count.value : null
}

// ---------------------------------------------------------------------------------------------
// Snapshots (session restore, tabs dragged between windows)

export interface AggregationTabSnapshot {
  stages: SavedPipelineStage[]
  selectedStageIndex: number
  readPreference: ReadPreferenceMode | null
  timeoutMs: string
  options: AggregationOptionsText
  previewSize: number
  previewSide: PreviewSide
  pageSize: number
  viewMode: ViewMode
  resultTab: ResultTab
  chart: ChartSettings
  autoRefresh: AutoRefreshSetting | null
}

const MAX_TEXT_LENGTH = 1_000_000
const MAX_NAME_LENGTH = 200

export function toAggregationTabSnapshot(state: AggregationTabState): AggregationTabSnapshot {
  return {
    stages: stagesToSaved(state.stages),
    selectedStageIndex: state.stages.findIndex((stage) => stage.id === state.selectedStageId),
    readPreference: state.readPreference,
    timeoutMs: state.timeoutMs,
    options: { ...state.options },
    previewSize: state.previewSize,
    previewSide: state.previewSide,
    pageSize: state.pageSize,
    viewMode: state.viewMode,
    resultTab: state.resultTab,
    chart: state.chart,
    autoRefresh: state.autoRefresh ? { ...state.autoRefresh } : null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, max = MAX_TEXT_LENGTH): string {
  return typeof value === 'string' && value.length <= max ? value : ''
}

function oneOf<T extends string | number>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback
}

/** Options from a snapshot or a saved pipeline; missing or invalid fields keep the default. */
export function optionsFrom(value: unknown): AggregationOptionsText {
  const defaults = DEFAULT_AGGREGATION_OPTIONS
  if (!isRecord(value)) return { ...defaults }
  const flag = (field: 'allowDiskUse' | 'bypassDocumentValidation'): boolean => {
    const raw = value[field]
    return typeof raw === 'boolean' ? raw : defaults[field]
  }
  return {
    allowDiskUse: flag('allowDiskUse'),
    collation: text(value['collation']),
    hint: text(value['hint']),
    let: text(value['let']),
    bypassDocumentValidation: flag('bypassDocumentValidation')
  }
}

function parseStage(value: unknown): StageState | null {
  if (!isRecord(value)) return null
  const operator = text(value['operator'], 64)
  if (!/^\$[A-Za-z][A-Za-z0-9]*$/.test(operator)) return null
  return {
    id: newStageId(),
    operator,
    body: text(value['body']),
    enabled: value['enabled'] !== false,
    name: text(value['name'], MAX_NAME_LENGTH)
  }
}

/** A fresh tab state with the snapshot's valid values applied (nothing is run). */
export function fromAggregationTabSnapshot(value: unknown): AggregationTabState {
  const base = createAggregationTabState()
  if (!isRecord(value)) return base
  const raw = Array.isArray(value['stages']) ? (value['stages'] as unknown[]) : []
  const stages = raw
    .slice(0, MAX_PIPELINE_STAGES)
    .map(parseStage)
    .filter((stage): stage is StageState => stage !== null)
  const index = value['selectedStageIndex']
  const selected = typeof index === 'number' && Number.isInteger(index) ? stages[index] : stages[0]
  return {
    ...base,
    stages,
    selectedStageId: selected?.id ?? stages[0]?.id ?? null,
    readPreference: READ_PREFERENCE_MODES.find((mode) => mode === value['readPreference']) ?? null,
    timeoutMs: text(value['timeoutMs'], 20),
    options: optionsFrom(value['options']),
    previewSize: oneOf(PREVIEW_SIZES, value['previewSize'], DEFAULT_PREVIEW_SIZE),
    previewSide: oneOf<PreviewSide>(['input', 'output'], value['previewSide'], 'output'),
    pageSize: oneOf(PAGE_SIZES, value['pageSize'], DEFAULT_PAGE_SIZE),
    viewMode: oneOf<ViewMode>(['tree', 'table'], value['viewMode'], base.viewMode),
    resultTab: oneOf<ResultTab>(
      ['result', 'chart', 'code', 'explain'],
      value['resultTab'],
      'result'
    ),
    // Tabs saved before charts have none: the defaults.
    chart: normalizeChartSettings(value['chart']),
    // Older snapshots have none.
    autoRefresh: parseAutoRefreshSetting(value['autoRefresh'])
  }
}
