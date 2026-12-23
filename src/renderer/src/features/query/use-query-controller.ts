import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SERVER_MESSAGE_CODES } from '@shared/query/error-codes'
import type { CollectionRef } from '@shared/types/explorer'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import type { QueryText, ShellParseResult } from '@shared/types/query'
import { guarded } from '../documents/guard'
import { refreshQueryTab } from '../auto-refresh/refresh-runs'
import type { AutoRefreshSetting } from '../auto-refresh/setting'
import { useRefreshSignal } from '../auto-refresh/store'
import { useAutoRefresh, type AutoRefreshControl } from '../auto-refresh/use-auto-refresh'
import type { QueryTab } from '../tabs/types'
import { consumeSkipRecord, recordHistory } from '../history/record'
import { useHistoryStore } from '../history/history-store'
import { queryToFields, recentQueries, sameFields, stepIndex } from '../history/history-model'
import {
  SHELL_FIELDS,
  runCount,
  runExplain,
  loadMore,
  runFind,
  stopOperations,
  validateFields
} from './actions'
import {
  parseCountField,
  parseTimeoutField,
  silentFindRunning,
  toQueryText,
  type OperationError,
  type QueryFields,
  type QueryTabState
} from './state'
import { getQueryTab, updateQueryTab, useQueryTab } from './store'

const VALIDATION_DELAY_MS = 250

/** Codes shown with their message: "The request is not valid" alone does not say why. */
const MESSAGE_CODES: readonly string[] = [...SERVER_MESSAGE_CODES, IPC_ERROR_CODES.invalidRequest]

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export interface FieldValidation {
  filter: ShellParseResult
  projection: ShellParseResult
  sort: ShellParseResult
  skipValid: boolean
  limitValid: boolean
  timeoutValid: boolean
  /** True when the query can run. */
  valid: boolean
}

export interface QueryController {
  state: QueryTabState
  target: CollectionRef
  validation: FieldValidation
  /** The typed query when it is valid (Save query, default query), else null. */
  validQuery: QueryText | null
  setFields: (patch: Partial<QueryFields>) => void
  update: (reducer: (state: QueryTabState) => QueryTabState) => void
  /** Runs the typed query from the first page (no count: totals only on request). */
  run: () => void
  /** "Run count": counts the documents matching the typed query. */
  runCountOnly: () => void
  /** Reloads the shown page of the last run query. */
  refresh: () => void
  /** Downloads more of the shown page, when it is not completely loaded. */
  loadMore: () => void
  /** Like `refresh`, without asking about pending changes (after a write). */
  reload: () => void
  goToPage: (page: number) => void
  setPageSize: (pageSize: number) => void
  /** Counts the documents of the last run query (counter "Count" button). */
  countShown: () => void
  explain: () => void
  stop: () => void
  stopCount: () => void
  stopExplain: () => void
  /** Puts a query (history, saved query) in the fields; `run` runs it at once. */
  loadQuery: (query: QueryText, options?: { run?: boolean }) => void
  /**
   * Alt+↑ (1, older) / Alt+↓ (-1, newer): the previous queries run on this collection.
   * Returns false when there is nothing further in that direction.
   */
  stepHistory: (direction: 1 | -1) => boolean
  /** Auto-refresh of the result (features/auto-refresh.md). */
  autoRefresh: AutoRefreshControl
  /**
   * Grows by one at every auto-refresh run: views reading their own data (the Chart view)
   * read it again when it changes.
   */
  refreshSignal: number
}

/** Alt+↑ / Alt+↓ position per tab: the queries stepped through and the text typed before. */
interface HistoryStep {
  index: number
  draft: QueryFields
  queries: QueryText[]
}
const historySteps = new Map<string, HistoryStep>()

/** Records a find in the history once it ended (not when superseded or stopped). */
function recordFind(tabId: string, target: CollectionRef, query: QueryText): void {
  const find = getQueryTab(tabId).find
  if (find.request?.query !== query) return
  if (find.status === 'done' && find.result) {
    void recordHistory({
      type: 'find',
      ...target,
      query,
      durationMs: find.result.durationMs,
      resultCount: find.result.documents.length,
      hasMore: find.result.hasMore
    })
  } else if (find.status === 'error' && find.error) {
    void recordHistory({ type: 'find', ...target, query, error: find.error })
  }
}

function recordCount(tabId: string, target: CollectionRef, query: QueryText): void {
  const count = getQueryTab(tabId).count
  if (count.query !== query) return
  if (count.status === 'done') {
    void recordHistory({
      type: 'count',
      ...target,
      query,
      durationMs: count.durationMs,
      resultCount: count.value
    })
  } else if (count.status === 'error' && count.error) {
    void recordHistory({ type: 'count', ...target, query, error: count.error })
  }
}

function recordExplain(tabId: string, target: CollectionRef, query: QueryText): void {
  const explain = getQueryTab(tabId).explain
  if (explain.query !== query) return
  if (explain.status === 'done' && explain.result) {
    void recordHistory({
      type: 'explain',
      ...target,
      query,
      durationMs: explain.result.summary.executionTimeMs,
      resultCount: explain.result.summary.docsReturned
    })
  } else if (explain.status === 'error' && explain.error) {
    void recordHistory({ type: 'explain', ...target, query, error: explain.error })
  }
}

/** A run refused because a shell field does not parse is recorded as failed. */
function recordInvalid(type: 'find' | 'count', fields: QueryFields, target: CollectionRef): void {
  const { results } = validateFields(fields)
  const failed = SHELL_FIELDS.map((name) => results[name]).find((result) => !result.ok)
  if (!failed || failed.ok) return
  void recordHistory({
    type,
    ...target,
    query: {
      filter: fields.filter,
      projection: fields.projection,
      sort: fields.sort,
      skip: parseCountField(fields.skip) ?? 0,
      limit: parseCountField(fields.limit) ?? 0
    },
    error: { code: failed.error.code, message: '' }
  })
}

/** State and commands of a query tab. */
export function useQueryController(tab: QueryTab): QueryController {
  const state = useQueryTab(tab.id)
  const tabId = tab.id
  const { connectionId, database, collection } = tab
  const target = useMemo<CollectionRef>(
    () => ({ connectionId, database, collection }),
    [connectionId, database, collection]
  )

  const debouncedFields = useDebouncedValue(state.fields, VALIDATION_DELAY_MS)
  const parsed = useMemo(() => validateFields(debouncedFields).results, [debouncedFields])
  const skipValid = parseCountField(state.fields.skip) !== null
  const limitValid = parseCountField(state.fields.limit) !== null
  const timeoutValid = parseTimeoutField(state.timeoutMs) !== null
  const validation: FieldValidation = {
    ...parsed,
    skipValid,
    limitValid,
    timeoutValid,
    valid:
      parsed.filter.ok &&
      parsed.projection.ok &&
      parsed.sort.ok &&
      skipValid &&
      limitValid &&
      timeoutValid
  }

  const update = useCallback(
    (reducer: (state: QueryTabState) => QueryTabState) => updateQueryTab(tabId, reducer),
    [tabId]
  )
  const setFields = useCallback(
    (patch: Partial<QueryFields>) =>
      updateQueryTab(tabId, (s) => ({ ...s, fields: { ...s.fields, ...patch } })),
    [tabId]
  )

  /** The typed query, validated now (not debounced); null when it cannot run. */
  const currentQuery = useCallback((): QueryText | null => {
    const current = getQueryTab(tabId)
    if (parseTimeoutField(current.timeoutMs) === null) return null
    return validateFields(current.fields).query
  }, [tabId])

  const run = useCallback(() => {
    // The automatic run of a collection just opened from the tree is not recorded.
    const record = !consumeSkipRecord(tabId)
    historySteps.delete(tabId)
    const query = currentQuery()
    if (!query) {
      if (record) recordInvalid('find', getQueryTab(tabId).fields, target)
      return
    }
    const current = getQueryTab(tabId)
    if (current.resultTab === 'code') {
      updateQueryTab(tabId, (s) => ({ ...s, resultTab: 'result' }))
    }
    // No count: totals are counted only on request (features/manual-count.md).
    guarded(tabId, 'navigate', () => {
      const done = runFind(tabId, target, query, 0, getQueryTab(tabId).pageSize)
      if (record) void done.then(() => recordFind(tabId, target, query))
    })
  }, [currentQuery, tabId, target])

  const runCountOnly = useCallback(() => {
    const query = currentQuery()
    if (!query) {
      recordInvalid('count', getQueryTab(tabId).fields, target)
      return
    }
    void runCount(tabId, target, query).then(() => recordCount(tabId, target, query))
  }, [currentQuery, tabId, target])

  const shown = useCallback(() => {
    const find = getQueryTab(tabId).find
    return find.result ?? (find.request ? { ...find.request } : null)
  }, [tabId])

  const goToPage = useCallback(
    (page: number) => {
      guarded(tabId, 'navigate', () => {
        const last = shown()
        if (last) void runFind(tabId, target, last.query, Math.max(0, page), last.pageSize)
      })
    },
    [shown, tabId, target]
  )

  const reload = useCallback(() => {
    const last = shown()
    if (!last) return
    // Reading the same page again (refresh, or after a write): a known total may be stale
    // (inserted or deleted documents), so it is forgotten rather than counted again.
    void runFind(tabId, target, last.query, last.page, last.pageSize, { forgetCount: true })
  }, [shown, tabId, target])

  const refresh = useCallback(() => guarded(tabId, 'navigate', reload), [tabId, reload])

  const more = useCallback(() => void loadMore(tabId, target), [tabId, target])

  const setPageSize = useCallback(
    (pageSize: number) => {
      guarded(tabId, 'navigate', () => {
        updateQueryTab(tabId, (s) => ({ ...s, pageSize }))
        const last = shown()
        if (last) void runFind(tabId, target, last.query, 0, pageSize)
      })
    },
    [shown, tabId, target]
  )

  const countShown = useCallback(() => {
    const last = shown()
    if (last) void runCount(tabId, target, last.query)
  }, [shown, tabId, target])

  const explain = useCallback(() => {
    const query = getQueryTab(tabId).find.result?.query ?? currentQuery()
    if (query) {
      void runExplain(tabId, target, query).then(() => recordExplain(tabId, target, query))
    }
  }, [currentQuery, tabId, target])

  const stop = useCallback(() => stopOperations(tabId), [tabId])
  const stopCount = useCallback(() => stopOperations(tabId, 'count'), [tabId])
  const stopExplain = useCallback(() => stopOperations(tabId, 'explain'), [tabId])

  const loadQuery = useCallback(
    (query: QueryText, options: { run?: boolean } = {}) => {
      historySteps.delete(tabId)
      updateQueryTab(tabId, (s) => ({ ...s, fields: queryToFields(query) }))
      if (options.run) run()
    },
    [tabId, run]
  )

  const stepHistory = useCallback(
    (direction: 1 | -1): boolean => {
      const fields = getQueryTab(tabId).fields
      let step = historySteps.get(tabId)
      const fieldsAt = (current: HistoryStep, index: number): QueryFields => {
        const query = index === -1 ? undefined : current.queries[index]
        return query ? queryToFields(query) : current.draft
      }
      const shown = step ? fieldsAt(step, step.index) : null
      // Typing after stepping starts again from the newest query.
      if (!step || !shown || !sameFields(shown, fields)) {
        const queries = recentQueries(useHistoryStore.getState().entries, target)
          .map((entry) => entry.query)
          .filter((query): query is QueryText => query !== null)
        step = { index: -1, draft: fields, queries }
      }
      let next = stepIndex(step.index, direction, step.queries.length)
      // Skip a query equal to what is already in the fields.
      while (next !== null && next >= 0) {
        const candidate = step.queries[next]
        if (!candidate || !sameFields(queryToFields(candidate), fields)) break
        next = stepIndex(next, direction, step.queries.length)
      }
      if (next === null) return false
      const nextFields = fieldsAt(step, next)
      historySteps.set(tabId, { ...step, index: next })
      updateQueryTab(tabId, (s) => ({ ...s, fields: nextFields }))
      return true
    },
    [tabId, target]
  )

  /** An auto-refresh run: the shown page again, keeping the view; no history, no count. */
  const silentRefresh = useCallback(() => refreshQueryTab(tabId, target), [tabId, target])

  const setAutoRefresh = useCallback(
    (autoRefresh: AutoRefreshSetting | null) =>
      updateQueryTab(tabId, (s) => ({ ...s, autoRefresh })),
    [tabId]
  )
  const { find } = state
  const autoRefresh = useAutoRefresh({
    tabId,
    connectionId,
    setting: state.autoRefresh,
    onSettingChange: setAutoRefresh,
    refresh: silentRefresh,
    ready:
      find.result !== null &&
      (find.status === 'done' || find.status === 'cancelled' || silentFindRunning(state)),
    disabledReason: state.resultTab === 'explain' ? 'explain' : null,
    draft: state.fields
  })
  const refreshSignal = useRefreshSignal(tabId)

  return {
    state,
    target,
    validation,
    validQuery: validation.valid ? toQueryText(state.fields) : null,
    setFields,
    update,
    run,
    runCountOnly,
    refresh,
    loadMore: more,
    reload,
    goToPage,
    setPageSize,
    countShown,
    explain,
    stop,
    stopCount,
    stopExplain,
    loadQuery,
    stepHistory,
    autoRefresh,
    refreshSignal
  }
}

/**
 * User-visible text of an operation error: the translation of its code and, for server
 * errors (or codes without a translation), the server's own message.
 */
export function useOperationErrorText(): (error: OperationError) => {
  title: string
  detail: string | null
} {
  const { t, i18n } = useTranslation('results')
  return useCallback(
    (error: OperationError) => {
      // Codes carry their namespace (`errors:query.server`); unprefixed ones are in `common`.
      const translated = i18n.exists(error.code, { ns: 'common' })
      const title = translated ? t(error.code, { ns: 'common' }) : t('states.errorTitle')
      const showMessage = !translated || MESSAGE_CODES.includes(error.code)
      const detail = showMessage && error.message ? error.message : null
      return { title, detail }
    },
    [t, i18n]
  )
}
