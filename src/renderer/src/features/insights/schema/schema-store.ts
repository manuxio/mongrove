import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import type { ReadPreferenceMode } from '@shared/types/connection'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import {
  SCHEMA_ANALYSIS_DEFAULT_SIZE,
  type SchemaAnalysis,
  type SchemaAnalysisProgress
} from '@shared/types/schema-analysis'
import { randomId } from '@renderer/lib/random-id'
import { toErrorInfo, type ErrorInfo } from '../../explorer/errors'
import { buildFieldTree, parentPaths, parseSampleSize } from './schema-model'

/** Up to this many fields, a first result opens with every field expanded. */
const EXPAND_ALL_FIELDS = 60

function initialExpansion(analysis: SchemaAnalysis): Record<string, true> {
  if (analysis.fields.length > EXPAND_ALL_FIELDS) return {}
  return Object.fromEntries(
    parentPaths(buildFieldTree(analysis.fields)).map((path) => [path, true as const])
  )
}

/** How often a running analysis asks for its progress. */
export const PROGRESS_INTERVAL_MS = 300

export type SchemaRun =
  | { state: 'idle' }
  | { state: 'running'; operationId: string; progress: SchemaAnalysisProgress | null }
  | { state: 'stopped' }
  | { state: 'error'; error: ErrorInfo }

/** What a schema tab keeps while another tab is shown (memory only, not in the session). */
export interface SchemaTabState {
  /** Sample size as typed. */
  sampleSize: string
  /** Filter in shell syntax, as typed ('' = none). */
  filter: string
  run: SchemaRun
  /** The last finished analysis (kept while analysing again). */
  analysis: SchemaAnalysis | null
  selectedPath: string | null
  /** Expanded paths of the field tree. */
  expanded: Record<string, true>
}

export function initialSchemaState(): SchemaTabState {
  return {
    sampleSize: String(SCHEMA_ANALYSIS_DEFAULT_SIZE),
    filter: '',
    run: { state: 'idle' },
    analysis: null,
    selectedPath: null,
    expanded: {}
  }
}

interface SchemaStore {
  tabs: Record<string, SchemaTabState>
}

export const useSchemaStore = create<SchemaStore>()(() => ({ tabs: {} }))

export function updateSchemaTab(
  tabId: string,
  reducer: (state: SchemaTabState) => SchemaTabState
): void {
  useSchemaStore.setState((store) => ({
    tabs: { ...store.tabs, [tabId]: reducer(store.tabs[tabId] ?? initialSchemaState()) }
  }))
}

export function useSchemaTab(tabId: string): SchemaTabState {
  return useSchemaStore((store) => store.tabs[tabId]) ?? INITIAL
}

const INITIAL = initialSchemaState()

function runningId(tabId: string): string | null {
  const run = useSchemaStore.getState().tabs[tabId]?.run
  return run?.state === 'running' ? run.operationId : null
}

/**
 * Runs the analysis of a schema tab with its sample size and filter. Progress is polled while
 * it runs; the result (or the error) lands in the tab's state, even if the tab is not shown.
 */
export async function startAnalysis(
  tabId: string,
  ref: CollectionRef,
  options: { readPreference?: ReadPreferenceMode } = {}
): Promise<void> {
  if (runningId(tabId)) return
  const state = useSchemaStore.getState().tabs[tabId] ?? initialSchemaState()
  const sampleSize = parseSampleSize(state.sampleSize)
  if (sampleSize === null) return
  const operationId = `schema-${randomId()}`
  updateSchemaTab(tabId, (s) => ({ ...s, run: { state: 'running', operationId, progress: null } }))
  const timer = window.setInterval(() => {
    void window.api.schema.analysisProgress(operationId).then(
      (progress) => {
        if (progress && runningId(tabId) === operationId) {
          updateSchemaTab(tabId, (s) =>
            s.run.state === 'running' ? { ...s, run: { ...s.run, progress } } : s
          )
        }
      },
      () => undefined
    )
  }, PROGRESS_INTERVAL_MS)
  try {
    const analysis = await window.api.schema.analyze({
      ...ref,
      operationId,
      sampleSize,
      filter: state.filter.trim(),
      ...(options.readPreference ? { readPreference: options.readPreference } : {})
    })
    if (runningId(tabId) !== operationId) return
    updateSchemaTab(tabId, (s) => ({
      ...s,
      run: { state: 'idle' },
      analysis,
      expanded: s.analysis === null ? initialExpansion(analysis) : s.expanded,
      selectedPath:
        s.selectedPath && analysis.fields.some((f) => f.path === s.selectedPath)
          ? s.selectedPath
          : (analysis.fields[0]?.path ?? null)
    }))
  } catch (error) {
    if (runningId(tabId) !== operationId) return
    const info = toErrorInfo(error)
    updateSchemaTab(tabId, (s) => ({
      ...s,
      run:
        info.code === QUERY_ERROR_CODES.cancelled
          ? { state: 'stopped' }
          : { state: 'error', error: info }
    }))
  } finally {
    window.clearInterval(timer)
  }
}

/** Stops the running analysis of a tab (on the client and on the server). */
export function stopAnalysis(tabId: string): void {
  const operationId = runningId(tabId)
  if (operationId) void window.api.schema.cancelAnalysis(operationId).catch(() => undefined)
}

/** A closed tab: its analysis is stopped and its state forgotten. */
export function disposeSchemaTab(tabId: string): void {
  stopAnalysis(tabId)
  useSchemaStore.setState((store) => {
    if (!(tabId in store.tabs)) return store
    const tabs = { ...store.tabs }
    delete tabs[tabId]
    return { tabs }
  })
}
