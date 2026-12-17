import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ChartSource } from '@shared/types/charts'
import type { ReadPreferenceMode } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { loadChartData, stopChartRead, type ChartReadPlan } from './actions'
import type { FieldInfo } from './field-discovery'
import { effectiveSort, fillDefaults, usedFields, type ChartSettings } from './settings'
import { missingField } from './shape'
import { useChartRuntime, type ChartRuntime } from './store'

export interface ChartDataParams {
  tabId: string
  target: CollectionRef
  /** null: nothing can be read (invalid query, $out / $merge). */
  source: ChartSource | null
  /** Identity of the source (target, query or pipeline, options). */
  sourceKey: string
  settings: ChartSettings
  onSettingsChange: (settings: ChartSettings) => void
  readPreference?: ReadPreferenceMode
  maxTimeMS?: number
  /** Changes when the chart must be read again silently (auto-refresh). */
  refreshSignal?: number
}

export interface ChartDataState {
  runtime: ChartRuntime
  /** Fields of the current source (empty before the first read). */
  fields: FieldInfo[]
  /** The settings with the empty pickers filled from the fields found. */
  settings: ChartSettings
  /** Reads again (Refresh); `silent` keeps the chart on screen. */
  refresh: (silent?: boolean) => void
  stop: () => void
}

/** The read plan of some settings: what identifies the data and which fields to project. */
export function planFor(
  sourceKey: string,
  settings: ChartSettings,
  fields: readonly FieldInfo[]
): ChartReadPlan {
  const filled = fillDefaults(settings, fields)
  const sort = effectiveSort(filled)
  return {
    dataKey: JSON.stringify([sourceKey, filled.maxDocuments, sort]),
    sort,
    fields: usedFields(filled),
    ready: missingField(filled) === null
  }
}

/**
 * Reads the chart's documents when the source, the data settings (max documents, sort) or
 * the fields used change, discovering the fields of a new source first. Chart type and style
 * changes reuse the documents already read when they hold the fields needed.
 */
export function useChartData(params: ChartDataParams): ChartDataState {
  const { tabId, source, sourceKey, settings, onSettingsChange, refreshSignal } = params
  const runtime = useChartRuntime(tabId)
  const fields = useMemo(
    () => (runtime.sourceKey === sourceKey ? (runtime.discovered ?? []) : []),
    [runtime.sourceKey, runtime.discovered, sourceKey]
  )
  const filled = useMemo(() => fillDefaults(settings, fields), [settings, fields])

  // Keep the defaults picked from the documents with the tab.
  useEffect(() => {
    if (filled !== settings) onSettingsChange(filled)
  }, [filled, settings, onSettingsChange])

  // The latest props, for reads that finish later (declared first: effects run in order).
  const latest = useRef(params)
  useEffect(() => {
    latest.current = params
  })

  const load = useCallback((silent: boolean) => {
    const current = latest.current
    if (!current.source) return
    void loadChartData(current.tabId, {
      target: current.target,
      source: current.source,
      sourceKey: current.sourceKey,
      maxDocuments: current.settings.maxDocuments,
      ...(current.readPreference ? { readPreference: current.readPreference } : {}),
      ...(current.maxTimeMS !== undefined ? { maxTimeMS: current.maxTimeMS } : {}),
      plan: (found) => planFor(current.sourceKey, latest.current.settings, found),
      silent
    })
  }, [])

  const plan = planFor(sourceKey, filled, fields)
  const discoveredHere = runtime.sourceKey === sourceKey && runtime.discovered !== null
  const covered =
    runtime.data !== null &&
    (runtime.data.fields === null || plan.fields.every((f) => runtime.data?.fields?.includes(f)))
  const upToDate = discoveredHere && covered && runtime.dataKey === plan.dataKey
  const needed = source !== null && !upToDate && (!discoveredHere || plan.ready)
  const wantKey = `${plan.dataKey}|${plan.fields.join(',')}|${discoveredHere ? 1 : 0}`
  const attempted = useRef<string | null>(null)

  useEffect(() => {
    if (!needed || attempted.current === wantKey) return
    attempted.current = wantKey
    load(false)
  }, [needed, wantKey, load])

  // Auto-refresh: read again silently, keeping settings and zoom.
  const lastSignal = useRef(refreshSignal)
  useEffect(() => {
    if (refreshSignal === lastSignal.current) return
    lastSignal.current = refreshSignal
    if (source) load(true)
  }, [refreshSignal, source, load])

  return {
    runtime,
    fields,
    settings: filled,
    refresh: (silent = false) => load(silent),
    stop: () => stopChartRead(tabId)
  }
}
