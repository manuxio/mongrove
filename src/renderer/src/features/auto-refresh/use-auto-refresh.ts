import { useCallback, useEffect, useMemo } from 'react'
import { useConnectionsStore } from '../connections/store'
import { useDocumentsStore } from '../documents/store'
import { connectionHealth } from '../states/ConnectionLostState'
import {
  useDialogOpen,
  useInlineEditorFocused,
  useTyping,
  useWindowHidden
} from './pause-conditions'
import type { AutoRefreshSetting } from './setting'
import {
  isAutoRefreshOn,
  schedulerFor,
  useAutoRefreshState,
  type AutoRefreshOutcome,
  type AutoRefreshState
} from './store'

/** Why the Auto-refresh button is disabled (shown as its tooltip). */
export type AutoRefreshDisabledReason = 'write' | 'explain' | 'connection'

/** Automatic pause reasons, in the order the first one is shown in the tooltip. */
export type AutoRefreshPauseReason =
  'inactive' | 'hidden' | 'disabled' | 'dialog' | 'editing' | 'typing' | 'notReady'

export interface AutoRefreshInput {
  tabId: string
  connectionId: string
  setting: AutoRefreshSetting | null
  onSettingChange: (setting: AutoRefreshSetting | null) => void
  /** Reads the last-run query or pipeline again, silently. */
  refresh: () => Promise<AutoRefreshOutcome>
  /** There is a result to refresh and no run started by the user is going on. */
  ready: boolean
  /** Not available here (besides a connection error, found from `connectionId`). */
  disabledReason: 'write' | 'explain' | null
  /** Changes on every edit of the query fields or the pipeline (typing pause). */
  draft: unknown
}

export interface AutoRefreshControl {
  state: AutoRefreshState
  /** The chosen interval (kept in the tab state), also while off after a restore. */
  intervalMs: number | null
  on: boolean
  disabledReason: AutoRefreshDisabledReason | null
  /** The first automatic pause reason, or null. */
  pauseReason: AutoRefreshPauseReason | null
  start: (intervalMs: number) => void
  turnOff: () => void
  pause: () => void
  resume: () => void
}

function useConnectionLocked(connectionId: string): boolean {
  return useConnectionsStore((store) => {
    const status = store.statuses[connectionId]
    // Same rule as the connection-lost banner (features/error-states.md).
    if (!status || status.state === 'disconnected' || status.state === 'connecting') return false
    return connectionHealth(status).kind !== 'ok'
  })
}

/**
 * Auto-refresh of a query or aggregation tab (features/auto-refresh.md): the scheduler of
 * the tab, its pause conditions and the commands of the toolbar button.
 */
export function useAutoRefresh(input: AutoRefreshInput): AutoRefreshControl {
  const { tabId, refresh, setting, onSettingChange } = input
  const scheduler = schedulerFor(tabId)
  const state = useAutoRefreshState(tabId)

  const connectionLocked = useConnectionLocked(input.connectionId)
  const disabledReason: AutoRefreshDisabledReason | null = connectionLocked
    ? 'connection'
    : input.disabledReason
  const hidden = useWindowHidden()
  const dialogOpen = useDialogOpen()
  const inlineEditing = useInlineEditorFocused()
  const pending = useDocumentsStore((s) => (s.tabs[tabId]?.pending.documents.length ?? 0) > 0)
  const typing = useTyping(input.draft)

  const reasons = useMemo(() => {
    const list: AutoRefreshPauseReason[] = []
    if (hidden) list.push('hidden')
    if (disabledReason) list.push('disabled')
    if (dialogOpen) list.push('dialog')
    if (inlineEditing || pending) list.push('editing')
    if (typing) list.push('typing')
    if (!input.ready) list.push('notReady')
    return list
  }, [hidden, disabledReason, dialogOpen, inlineEditing, pending, typing, input.ready])

  useEffect(() => {
    scheduler.setRunner(refresh)
  }, [scheduler, refresh])

  useEffect(() => {
    scheduler.setPauseReasons(reasons)
  }, [scheduler, reasons])

  // Shown only while the tab is active: another tab pauses it.
  useEffect(() => () => scheduler.setPauseReasons(['inactive']), [scheduler])

  const start = useCallback(
    (intervalMs: number) => {
      onSettingChange({ intervalMs })
      scheduler.start(intervalMs)
    },
    [scheduler, onSettingChange]
  )
  const turnOff = useCallback(() => {
    onSettingChange(null)
    scheduler.stop()
  }, [scheduler, onSettingChange])
  const pause = useCallback(() => scheduler.setUserPaused(true), [scheduler])
  const resume = useCallback(() => {
    const intervalMs = setting?.intervalMs
    // Stopped after errors, or off after a restore: start again with the kept interval.
    if (state.status === 'stopped' || state.status === 'off') {
      if (intervalMs !== undefined) scheduler.start(intervalMs)
    } else scheduler.setUserPaused(false)
  }, [scheduler, setting, state.status])

  return {
    state,
    intervalMs: setting?.intervalMs ?? null,
    on: isAutoRefreshOn(state),
    disabledReason,
    pauseReason: state.userPaused
      ? null
      : ((state.pauseReasons[0] as AutoRefreshPauseReason) ?? null),
    start,
    turnOff,
    pause,
    resume
  }
}
