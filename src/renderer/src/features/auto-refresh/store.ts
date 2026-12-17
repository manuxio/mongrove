/**
 * Running auto-refresh schedulers, one per tab id, and their state for React
 * (features/auto-refresh.md). Memory only: a restored tab or a restarted app has no
 * scheduler, so auto-refresh is off until the user starts it.
 *
 * Only the active tab is mounted: its view registers the refresh function and the pause
 * reasons; when the view unmounts (another tab is shown) the scheduler is paused with the
 * `inactive` reason and keeps its state.
 */
import { create } from 'zustand'
import type { OperationError } from '../query/state'
import {
  AutoRefreshScheduler,
  initialSchedulerState,
  type RefreshOutcome,
  type SchedulerState
} from './scheduler'

export type AutoRefreshState = SchedulerState<OperationError>
export type AutoRefreshOutcome = RefreshOutcome<OperationError>

interface AutoRefreshStore {
  tabs: Record<string, AutoRefreshState>
}

export const useAutoRefreshStore = create<AutoRefreshStore>()(() => ({ tabs: {} }))

const schedulers = new Map<string, AutoRefreshScheduler<OperationError>>()
const IDLE_STATE: AutoRefreshState = initialSchedulerState<OperationError>()
const NOTHING_TO_RUN = (): Promise<AutoRefreshOutcome> => Promise.resolve({ status: 'skipped' })

function publish(tabId: string, state: AutoRefreshState): void {
  useAutoRefreshStore.setState((store) => ({ tabs: { ...store.tabs, [tabId]: state } }))
}

/** The tab's scheduler, created on first use. */
export function schedulerFor(tabId: string): AutoRefreshScheduler<OperationError> {
  let scheduler = schedulers.get(tabId)
  if (!scheduler) {
    scheduler = new AutoRefreshScheduler<OperationError>({
      run: NOTHING_TO_RUN,
      onChange: (state) => publish(tabId, state)
    })
    schedulers.set(tabId, scheduler)
  }
  return scheduler
}

/** Forgets a tab's scheduler (tab closed, moved to another window, or restored). */
export function disposeAutoRefresh(tabId: string): void {
  const scheduler = schedulers.get(tabId)
  if (!scheduler) return
  scheduler.dispose()
  schedulers.delete(tabId)
  useAutoRefreshStore.setState((store) => {
    const { [tabId]: _removed, ...rest } = store.tabs
    return { tabs: rest }
  })
}

export function useAutoRefreshState(tabId: string): AutoRefreshState {
  return useAutoRefreshStore((store) => store.tabs[tabId] ?? IDLE_STATE)
}

/** True while auto-refresh is on for the tab (running, waiting, paused): the tab title mark. */
export function isAutoRefreshOn(state: AutoRefreshState | undefined): boolean {
  return state !== undefined && state.status !== 'off' && state.status !== 'stopped'
}

/**
 * The refresh tick of a tab: a counter that grows by one at every auto-refresh run. Views
 * that read their own data (the Chart view, features/query-charts.md) read it again when
 * it changes.
 */
export function useRefreshSignal(tabId: string): number {
  return useAutoRefreshStore((store) => store.tabs[tabId]?.runs ?? 0)
}
