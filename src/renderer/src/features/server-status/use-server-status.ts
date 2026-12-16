import { useCallback, useEffect, useRef, useState } from 'react'
import type { CurrentOpResponse, ServerStatusSnapshot } from '@shared/types/server-status'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { appendSample, toSample } from './metrics'
import { useServerStatusStore, useServerStatusTabState } from './store'

export interface Polled<T> {
  /** The last data received (kept while a refresh fails). */
  data: T | null
  /** The error of the last refresh, cleared by the next success. */
  error: ErrorInfo | null
  /** When `data` was received (ms since epoch). */
  updatedAt: number | null
}

const EMPTY = { data: null, error: null, updatedAt: null }

export interface ServerStatusData {
  overview: Polled<ServerStatusSnapshot>
  ops: Polled<CurrentOpResponse>
  /** Refreshes now (also while paused). */
  refresh: () => void
}

/**
 * Loads the server status and the current operations of a connection, then again at the
 * tab's interval until paused. Runs only while the tab is shown (only the active tab is
 * mounted); the chart's samples stay in the store meanwhile. Refreshes never overlap.
 */
export function useServerStatus(tabId: string, connectionId: string): ServerStatusData {
  const { interval, paused, includeIdle } = useServerStatusTabState(tabId)
  const [overview, setOverview] = useState<Polled<ServerStatusSnapshot>>(EMPTY)
  const [ops, setOps] = useState<Polled<CurrentOpResponse>>(EMPTY)
  const running = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const refresh = useCallback((): Promise<void> => {
    if (running.current) return Promise.resolve()
    running.current = true
    return Promise.allSettled([
      window.api.serverStatus.overview(connectionId),
      window.api.serverStatus.currentOp({ connectionId, includeIdle })
    ]).then(([status, current]) => {
      running.current = false
      if (!mounted.current) return
      const now = Date.now()
      if (status.status === 'fulfilled') {
        setOverview({ data: status.value, error: null, updatedAt: now })
        useServerStatusStore.getState().update(tabId, (state) => ({
          ...state,
          samples: appendSample(state.samples, toSample(status.value, now))
        }))
      } else {
        setOverview((previous) => ({ ...previous, error: toErrorInfo(status.reason) }))
      }
      if (current.status === 'fulfilled') {
        setOps({ data: current.value, error: null, updatedAt: now })
      } else {
        setOps((previous) => ({ ...previous, error: toErrorInfo(current.reason) }))
      }
    })
  }, [tabId, connectionId, includeIdle])

  useEffect(() => {
    void refresh()
    if (paused) return
    const timer = window.setInterval(() => void refresh(), interval)
    return () => window.clearInterval(timer)
  }, [refresh, paused, interval])

  return { overview, ops, refresh: () => void refresh() }
}

/** Re-renders every second, for "updated N s ago". */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}
