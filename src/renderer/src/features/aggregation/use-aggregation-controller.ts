import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AGGREGATION_OPTION_FIELDS,
  parseAggregationOption,
  parseAggregationOptions,
  type AggregationOptionField
} from '@shared/aggregation/options'
import { formatPipelineShell, parsePipeline, parseStage } from '@shared/aggregation/pipeline'
import type { PipelineStageText } from '@shared/types/aggregation'
import type { CollectionRef } from '@shared/types/explorer'
import type { ShellParseResult } from '@shared/types/query'
import { recordHistory } from '../history/record'
import type { AutoRefreshSetting } from '../auto-refresh/setting'
import { refreshAggregationTab } from '../auto-refresh/refresh-runs'
import { useRefreshSignal } from '../auto-refresh/store'
import { useAutoRefresh, type AutoRefreshControl } from '../auto-refresh/use-auto-refresh'
import { parseTimeoutField } from '../query/state'
import {
  runCount,
  runExplain,
  loadMore,
  runPipeline,
  runWritePipeline,
  stopOperations
} from './actions'
import {
  enabledStages,
  endsWithWrite,
  removeStage,
  silentRunRunning,
  type AggregationTabState,
  type StageState
} from './state'
import { getAggregationTab, updateAggregationTab, useAggregationTab } from './store'

const VALIDATION_DELAY_MS = 250

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export interface PipelineValidation {
  /** Parse result of every stage, by stage id (debounced). */
  stages: Record<string, ShellParseResult>
  /** The timeout field holds a valid number (or is empty). */
  timeoutValid: boolean
  /** Parse result of the Options panel's text fields (debounced). */
  options: Record<AggregationOptionField, ShellParseResult>
  /** Every option parses. */
  optionsValid: boolean
  /**
   * True when the enabled stages parse, $out / $merge, if any, is last, and the timeout and
   * options are valid.
   */
  valid: boolean
}

export interface AggregationController {
  tabId: string
  state: AggregationTabState
  target: CollectionRef
  validation: PipelineValidation
  update: (reducer: (state: AggregationTabState) => AggregationTabState) => void
  /** True when the enabled pipeline ends with $out / $merge (Run asks for confirmation). */
  writes: boolean
  /** Runs the pipeline from the first page (not for $out / $merge: see `runWrite`). */
  run: () => void
  /** Runs the confirmed $out / $merge pipeline. */
  runWrite: (confirmName: string | undefined) => void
  goToPage: (page: number) => void
  setPageSize: (pageSize: number) => void
  /** Downloads more of the shown page, when it is not completely loaded. */
  loadMore: () => void
  refresh: () => void
  countShown: () => void
  /** "Run count": counts the documents the typed pipeline returns. */
  countCurrent: () => void
  explain: () => void
  stop: () => void
  stopCount: () => void
  stopExplain: () => void
  /** Stage waiting for the delete confirmation, or null. */
  deletingStageId: string | null
  /** Asks for confirmation before deleting a stage (button, Delete key, context menu). */
  requestDeleteStage: (id: string) => void
  /** Closes the confirmation (`confirmed`: delete the stage). */
  finishDeleteStage: (confirmed: boolean) => void
  /** Auto-refresh of the result (features/auto-refresh.md). */
  autoRefresh: AutoRefreshControl
  /**
   * Grows by one at every auto-refresh run: views reading their own data (the Chart view)
   * read it again when it changes.
   */
  refreshSignal: number
}

function validate(stages: readonly StageState[]): Record<string, ShellParseResult> {
  const results: Record<string, ShellParseResult> = {}
  for (const stage of stages) {
    results[stage.id] = parseStage({ operator: stage.operator, body: stage.body })
  }
  return results
}

/** The enabled stages, validated now (not debounced); null when the pipeline cannot run. */
function currentStages(tabId: string): PipelineStageText[] | null {
  const state = getAggregationTab(tabId)
  if (parseTimeoutField(state.timeoutMs) === null) return null
  if (!parseAggregationOptions(state.options).ok) return null
  const stages = enabledStages(state.stages)
  return parsePipeline(stages).ok ? stages : null
}

function recordRun(tabId: string, target: CollectionRef, stages: PipelineStageText[]): void {
  const run = getAggregationTab(tabId).run
  if (run.request?.stages !== stages) return
  const text = formatPipelineShell(stages)
  if (run.status === 'done' && run.result) {
    void recordHistory({
      type: 'aggregate',
      ...target,
      text,
      durationMs: run.result.durationMs,
      resultCount: run.result.documents.length,
      hasMore: run.result.hasMore
    })
  } else if (run.status === 'done' && run.written) {
    void recordHistory({ type: 'aggregate', ...target, text, durationMs: run.written.durationMs })
  } else if (run.status === 'error' && run.error) {
    void recordHistory({ type: 'aggregate', ...target, text, error: run.error })
  }
}

/** A run refused because a stage does not parse is recorded as failed. */
function recordInvalid(tabId: string, target: CollectionRef): void {
  const stages = enabledStages(getAggregationTab(tabId).stages)
  const result = parsePipeline(stages)
  if (result.ok) return
  void recordHistory({
    type: 'aggregate',
    ...target,
    text: formatPipelineShell(stages),
    error: { code: result.error.code, message: '' }
  })
}

/** State and commands of an aggregation tab. */
export function useAggregationController(
  tab: CollectionRef & { id: string }
): AggregationController {
  const tabId = tab.id
  const state = useAggregationTab(tabId)
  const { connectionId, database, collection } = tab
  const target = useMemo<CollectionRef>(
    () => ({ connectionId, database, collection }),
    [connectionId, database, collection]
  )

  const debouncedStages = useDebouncedValue(state.stages, VALIDATION_DELAY_MS)
  const parsed = useMemo(() => validate(debouncedStages), [debouncedStages])
  const timeoutValid = parseTimeoutField(state.timeoutMs) !== null
  const enabled = useMemo(() => enabledStages(debouncedStages), [debouncedStages])
  const pipelineOk = useMemo(() => parsePipeline(enabled).ok, [enabled])
  const debouncedOptions = useDebouncedValue(state.options, VALIDATION_DELAY_MS)
  const options = useMemo(() => {
    const results = {} as Record<AggregationOptionField, ShellParseResult>
    for (const field of AGGREGATION_OPTION_FIELDS) {
      results[field] = parseAggregationOption(field, debouncedOptions[field])
    }
    return results
  }, [debouncedOptions])
  const optionsValid = AGGREGATION_OPTION_FIELDS.every((field) => options[field].ok)
  const validation: PipelineValidation = {
    stages: parsed,
    timeoutValid,
    options,
    optionsValid,
    valid: pipelineOk && timeoutValid && optionsValid
  }
  const writes = endsWithWrite(enabledStages(state.stages))

  const update = useCallback(
    (reducer: (state: AggregationTabState) => AggregationTabState) =>
      updateAggregationTab(tabId, reducer),
    [tabId]
  )

  const showResult = useCallback(() => {
    if (getAggregationTab(tabId).resultTab === 'code') {
      updateAggregationTab(tabId, (s) => ({ ...s, resultTab: 'result' }))
    }
  }, [tabId])

  const run = useCallback(() => {
    const stages = currentStages(tabId)
    if (!stages) {
      recordInvalid(tabId, target)
      return
    }
    if (endsWithWrite(stages)) return
    showResult()
    const pageSize = getAggregationTab(tabId).pageSize
    void runPipeline(tabId, target, stages, 0, pageSize).then(() =>
      recordRun(tabId, target, stages)
    )
  }, [tabId, target, showResult])

  const runWrite = useCallback(
    (confirmName: string | undefined) => {
      const stages = currentStages(tabId)
      if (!stages || !endsWithWrite(stages)) return
      showResult()
      void runWritePipeline(tabId, target, stages, confirmName).then(() =>
        recordRun(tabId, target, stages)
      )
    },
    [tabId, target, showResult]
  )

  const shown = useCallback(() => {
    const current = getAggregationTab(tabId).run
    if (current.result) return current.result
    return current.request && !current.request.write ? current.request : null
  }, [tabId])

  const goToPage = useCallback(
    (page: number) => {
      const last = shown()
      if (last) void runPipeline(tabId, target, last.stages, Math.max(0, page), last.pageSize)
    },
    [shown, tabId, target]
  )

  const refresh = useCallback(() => {
    const last = shown()
    if (last) {
      void runPipeline(tabId, target, last.stages, last.page, last.pageSize, { reload: true })
    }
  }, [shown, tabId, target])

  const more = useCallback(() => void loadMore(tabId, target), [tabId, target])

  const setPageSize = useCallback(
    (pageSize: number) => {
      updateAggregationTab(tabId, (s) => ({ ...s, pageSize }))
      const last = shown()
      if (last) void runPipeline(tabId, target, last.stages, 0, pageSize)
    },
    [shown, tabId, target]
  )

  const countShown = useCallback(() => {
    const last = shown()
    if (last) void runCount(tabId, target, last.stages)
  }, [shown, tabId, target])

  const countCurrent = useCallback(() => {
    const stages = currentStages(tabId)
    if (stages && !endsWithWrite(stages)) void runCount(tabId, target, stages)
  }, [tabId, target])

  const explain = useCallback(() => {
    const result = getAggregationTab(tabId).run.result
    const stages = result?.stages ?? currentStages(tabId)
    if (stages && !endsWithWrite(stages)) void runExplain(tabId, target, stages)
  }, [tabId, target])

  const [deletingStageId, setDeletingStageId] = useState<string | null>(null)
  const requestDeleteStage = useCallback((id: string) => setDeletingStageId(id), [])
  const finishDeleteStage = useCallback(
    (confirmed: boolean) => {
      if (confirmed && deletingStageId) {
        const id = deletingStageId
        updateAggregationTab(tabId, (s) => removeStage(s, id))
      }
      setDeletingStageId(null)
    },
    [deletingStageId, tabId]
  )

  const stop = useCallback(() => stopOperations(tabId, 'run'), [tabId])
  const stopCount = useCallback(() => stopOperations(tabId, 'count'), [tabId])
  const stopExplain = useCallback(() => stopOperations(tabId, 'explain'), [tabId])

  /** An auto-refresh run: the shown page of the last-run pipeline again, keeping the view. */
  const silentRefresh = useCallback(() => refreshAggregationTab(tabId, target), [tabId, target])

  const setAutoRefresh = useCallback(
    (autoRefresh: AutoRefreshSetting | null) =>
      updateAggregationTab(tabId, (s) => ({ ...s, autoRefresh })),
    [tabId]
  )
  const { run: runState } = state
  const draft = useMemo(() => [state.stages, state.options], [state.stages, state.options])
  const autoRefresh = useAutoRefresh({
    tabId,
    connectionId,
    setting: state.autoRefresh,
    onSettingChange: setAutoRefresh,
    refresh: silentRefresh,
    ready:
      runState.result !== null &&
      (runState.status === 'done' || runState.status === 'cancelled' || silentRunRunning(state)),
    // $out / $merge need a confirmation at every run.
    disabledReason:
      writes || runState.written !== null
        ? 'write'
        : state.resultTab === 'explain'
          ? 'explain'
          : null,
    draft
  })
  const refreshSignal = useRefreshSignal(tabId)

  return {
    tabId,
    state,
    target,
    validation,
    update,
    writes,
    run,
    runWrite,
    goToPage,
    setPageSize,
    loadMore: more,
    refresh,
    countShown,
    countCurrent,
    explain,
    stop,
    stopCount,
    stopExplain,
    deletingStageId,
    requestDeleteStage,
    finishDeleteStage,
    autoRefresh,
    refreshSignal
  }
}
