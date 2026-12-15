import { useSettingsStore } from '../settings/settings-store'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText, ShellParseResult } from '@shared/types/query'
import { guarded } from '../documents/guard'
import type { QueryTab } from '../tabs/types'
import { runCount, runExplain, runFind, stopOperations, validateFields } from './actions'
import {
  knownTotal,
  parseCountField,
  parseTimeoutField,
  type OperationError,
  type QueryFields,
  type QueryTabState
} from './state'
import { getQueryTab, updateQueryTab, useQueryTab } from './store'

const VALIDATION_DELAY_MS = 250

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
  setFields: (patch: Partial<QueryFields>) => void
  update: (reducer: (state: QueryTabState) => QueryTabState) => void
  /** Runs the typed query from the first page, then counts in the background. */
  run: () => void
  /** "Run count": counts the documents matching the typed query. */
  runCountOnly: () => void
  /** Reloads the shown page of the last run query. */
  refresh: () => void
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
    const query = currentQuery()
    if (!query) return
    const current = getQueryTab(tabId)
    if (current.resultTab === 'code') {
      updateQueryTab(tabId, (s) => ({ ...s, resultTab: 'result' }))
    }
    // Settings › "Count all matching documents in the background" (on by default).
    const countAfter = useSettingsStore.getState().settings?.query.countInBackground ?? true
    guarded(tabId, 'navigate', () => {
      void runFind(tabId, target, query, 0, getQueryTab(tabId).pageSize, { countAfter })
    })
  }, [currentQuery, tabId, target])

  const runCountOnly = useCallback(() => {
    const query = currentQuery()
    if (query) void runCount(tabId, target, query)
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
    // (inserted or deleted documents), so it is counted again.
    const countAfter = knownTotal(getQueryTab(tabId)) !== null
    void runFind(tabId, target, last.query, last.page, last.pageSize, { countAfter })
  }, [shown, tabId, target])

  const refresh = useCallback(() => guarded(tabId, 'navigate', reload), [tabId, reload])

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
    if (query) void runExplain(tabId, target, query)
  }, [currentQuery, tabId, target])

  const stop = useCallback(() => stopOperations(tabId), [tabId])
  const stopCount = useCallback(() => stopOperations(tabId, 'count'), [tabId])
  const stopExplain = useCallback(() => stopOperations(tabId, 'explain'), [tabId])

  return {
    state,
    target,
    validation,
    setFields,
    update,
    run,
    runCountOnly,
    refresh,
    reload,
    goToPage,
    setPageSize,
    countShown,
    explain,
    stop,
    stopCount,
    stopExplain
  }
}

const MESSAGE_KEPT: readonly string[] = [QUERY_ERROR_CODES.server, QUERY_ERROR_CODES.timeout]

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
      const showMessage = !translated || MESSAGE_KEPT.includes(error.code)
      const detail = showMessage && error.message ? error.message : null
      return { title, detail }
    },
    [t, i18n]
  )
}
