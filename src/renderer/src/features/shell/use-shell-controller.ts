import { useCallback, useEffect, useRef, useState } from 'react'
import type { SavedConnection } from '@shared/types/connection'
import type { ShellTab } from '../tabs/types'
import type { ShellEditorCompletion, ShellEditorHandle } from './editor/types'
import {
  completeShellCode,
  fetchMoreResults,
  restartShell,
  runShellCode,
  startShellSession,
  stopShellRun,
  syncShellLock
} from './actions'
import {
  canRun,
  destructiveConfirmation,
  type DestructiveConfirmation,
  type RunScope,
  type ShellTabState
} from './state'
import { updateShellTab, useShellTab } from './store'

/** A run waiting for the destructive-call confirmation. */
export interface PendingRun {
  code: string
  confirmation: DestructiveConfirmation
  /** The database named (and typed, when required) in the confirmation. */
  database: string
}

export interface ShellController {
  tabId: string
  state: ShellTabState
  editorRef: React.RefObject<ShellEditorHandle | null>
  hasSelection: boolean
  setHasSelection: (value: boolean) => void
  setText: (text: string) => void
  /** A run can start now (session ready, nothing running). */
  runnable: boolean
  /** Run all / selection / line; asks first when the code has destructive calls. */
  requestRun: (scope: RunScope) => void
  pending: PendingRun | null
  /** Closes the confirmation; `confirmed` runs the code. */
  finishPending: (confirmed: boolean) => void
  /** Runs `use <database>` (the context selector). */
  switchDatabase: (database: string) => void
  stop: () => void
  restart: () => void
  /** Starts the session again after it failed to start or was lost. */
  start: () => void
  more: (resultId: string) => void
  /** Autocompletion for the editor. */
  getCompletions: (codeBeforeCursor: string) => Promise<ShellEditorCompletion[]>
}

/**
 * State and commands of a SmartShell tab: starts the session when the tab is first shown and
 * keeps its read-only guard in step with the tab lock. The session ends when the tab closes
 * (tabs store).
 */
export function useShellController(
  tab: ShellTab,
  connection: SavedConnection | undefined,
  locked: boolean
): ShellController {
  const tabId = tab.id
  const state = useShellTab(tabId)
  const editorRef = useRef<ShellEditorHandle | null>(null)
  const [hasSelection, setHasSelection] = useState(false)
  const [pending, setPending] = useState<PendingRun | null>(null)
  const { connectionId, database } = tab

  const start = useCallback(() => {
    void startShellSession(tabId, { connectionId, database, locked })
  }, [tabId, connectionId, database, locked])

  // The session starts when the tab is first shown.
  const idle = state.status === 'idle'
  useEffect(() => {
    if (idle) start()
  }, [idle, start])

  // The tab lock drives the read-only guard of the session.
  const sessionLocked = state.session?.locked
  useEffect(() => {
    if (sessionLocked !== undefined && sessionLocked !== locked) void syncShellLock(tabId, locked)
  }, [sessionLocked, locked, tabId])

  const setText = useCallback(
    (text: string) => updateShellTab(tabId, (s) => ({ ...s, text })),
    [tabId]
  )

  const typed = connection?.config.appearance.typedConfirmation ?? false
  const requestRun = useCallback(
    (scope: RunScope) => {
      const editor = editorRef.current
      const code =
        scope === 'all'
          ? state.text
          : scope === 'selection'
            ? (editor?.getSelectionText() ?? '')
            : (editor?.getCurrentLineText() ?? '')
      if (code.trim() === '' || !canRun(state)) return
      const confirmation = destructiveConfirmation(code, typed)
      if (confirmation) setPending({ code, confirmation, database })
      else void runShellCode(tabId, code)
    },
    [state, typed, database, tabId]
  )

  const finishPending = useCallback(
    (confirmed: boolean) => {
      if (confirmed && pending) void runShellCode(tabId, pending.code)
      setPending(null)
    },
    [pending, tabId]
  )

  const switchDatabase = useCallback(
    (next: string) => {
      if (next !== database) void runShellCode(tabId, `use ${next}`)
    },
    [database, tabId]
  )

  const getCompletions = useCallback((code: string) => completeShellCode(tabId, code), [tabId])

  return {
    tabId,
    state,
    editorRef,
    hasSelection,
    setHasSelection,
    setText,
    runnable: canRun(state),
    requestRun,
    pending,
    finishPending,
    switchDatabase,
    stop: () => stopShellRun(tabId),
    restart: () => void restartShell(tabId),
    start,
    more: (resultId: string) => void fetchMoreResults(tabId, resultId),
    getCompletions
  }
}
