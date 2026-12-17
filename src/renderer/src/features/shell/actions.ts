/**
 * Commands of a SmartShell tab (features/smartshell.md). They run outside React, so a run
 * goes on (and its output is kept) while another tab is shown.
 */
import type { HistoryError } from '@shared/types/history'
import { shellHistoryText } from '@shared/shell/history-redact'
import {
  SHELL_ERROR_CODES,
  type ShellCompletion,
  type ShellError,
  type ShellOutputEvent
} from '@shared/types/shell'
import { randomId } from '@renderer/lib/random-id'
import { recordHistory } from '../history/record'
import { toOperationError } from '../query/actions'
import { useTabsStore } from '../tabs/store'
import {
  canRun,
  finishMore,
  finishRun,
  lockChanged,
  noticeReceived,
  printed,
  runFailed,
  sessionFailed,
  sessionRestarted,
  sessionStarted,
  startingSession,
  startMore,
  startRun,
  stripAnsi
} from './state'
import { findShellTab, getShellTab, updateShellTab, useShellStore } from './store'

let subscribed = false

function tabOfSession(sessionId: string): string | null {
  for (const [tabId, state] of Object.entries(useShellStore.getState().tabs)) {
    if (state.session?.id === sessionId) return tabId
  }
  return null
}

function onOutput(event: ShellOutputEvent): void {
  const tabId = tabOfSession(event.sessionId)
  if (!tabId) return
  updateShellTab(tabId, (state) =>
    event.kind === 'print'
      ? printed(state, event.runId, event.values)
      : noticeReceived(state, event.code)
  )
}

/** Listens to `shell:output` once for the whole window; events are routed by session. */
function ensureOutputSubscription(): void {
  if (subscribed) return
  subscribed = true
  window.api.shell.onOutput(onOutput)
}

/** Updates the tab's database after a run (`use` may have changed it). */
function followDatabase(tabId: string, database: string): void {
  if (database) useTabsStore.getState().setShellDatabase(tabId, database)
}

/** Starts the tab's session, unless it has one or is starting it. */
export async function startShellSession(
  tabId: string,
  request: { connectionId: string; database: string; locked: boolean }
): Promise<void> {
  const current = getShellTab(tabId)
  if (current.session || current.status === 'starting') return
  ensureOutputSubscription()
  updateShellTab(tabId, startingSession)
  try {
    const response = await window.api.shell.start(request)
    if (!findShellTab(tabId)) {
      // The tab was closed while the shell started.
      await window.api.shell.close(response.sessionId).catch(() => undefined)
      return
    }
    updateShellTab(tabId, (state) => sessionStarted(state, response, request.locked))
  } catch (error) {
    if (findShellTab(tabId))
      updateShellTab(tabId, (state) => sessionFailed(state, toOperationError(error)))
  }
}

/** The history form of a runtime error: Mongrove's own by code, the runtime's as text. */
export function shellHistoryError(error: ShellError): HistoryError {
  if (error.mongroveCode) return { code: error.mongroveCode, message: '' }
  const message = stripAnsi(error.message).trim()
  return {
    code: SHELL_ERROR_CODES.runFailed,
    message: error.name ? `${error.name}: ${message}` : message
  }
}

/** The tab's connection and database when a run starts (where the history records it). */
function runTarget(tabId: string): { connectionId: string; database: string } | null {
  const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId)
  return tab?.kind === 'shell' ? { connectionId: tab.connectionId, database: tab.database } : null
}

export interface RunOptions {
  /** Record the run in the query history (default true; not for the context selector). */
  record?: boolean
}

/**
 * Runs code in the tab's session (the caller already asked for any confirmation). The run
 * is recorded in the query history with type `shell` (features/smartshell.md, "History").
 */
export async function runShellCode(
  tabId: string,
  code: string,
  options: RunOptions = {}
): Promise<void> {
  const state = getShellTab(tabId)
  const session = state.session
  if (!session || !canRun(state) || code.trim() === '') return
  // Code that handles passwords is not recorded (features/smartshell.md, "History").
  const historyText = options.record === false ? null : shellHistoryText(code)
  const target = historyText === null ? null : runTarget(tabId)
  const runId = randomId()
  const started = performance.now()
  updateShellTab(tabId, (s) => startRun(s, runId, code))
  try {
    const response = await window.api.shell.evaluate({ sessionId: session.id, runId, code })
    updateShellTab(tabId, (s) => finishRun(s, runId, code, response))
    followDatabase(tabId, response.database)
    if (target) {
      void recordHistory({
        type: 'shell',
        ...target,
        text: historyText ?? '',
        durationMs: response.durationMs,
        error: response.ok ? null : shellHistoryError(response.error)
      })
    }
  } catch (error) {
    const failure = toOperationError(error)
    updateShellTab(tabId, (s) => runFailed(s, runId, failure))
    if (target) {
      void recordHistory({
        type: 'shell',
        ...target,
        text: historyText ?? '',
        durationMs: Math.round(performance.now() - started),
        error: { code: failure.code, message: failure.message }
      })
    }
  }
}

/** "More": the next batch of a cursor result (`it` in mongosh). */
export async function fetchMoreResults(tabId: string, resultId: string): Promise<void> {
  const state = getShellTab(tabId)
  const session = state.session
  if (!session || !canRun(state)) return
  const runId = randomId()
  updateShellTab(tabId, (s) => startMore(s, runId, resultId))
  if (getShellTab(tabId).run?.id !== runId) return
  try {
    const response = await window.api.shell.evaluate({ sessionId: session.id, runId, code: 'it' })
    updateShellTab(tabId, (s) => finishMore(s, runId, response))
  } catch (error) {
    updateShellTab(tabId, (s) => runFailed(s, runId, toOperationError(error)))
  }
}

/** Stop: interrupts the running code (main kills the process if it does not stop). */
export function stopShellRun(tabId: string): void {
  const sessionId = getShellTab(tabId).session?.id
  if (!sessionId) return
  window.api.shell.interrupt(sessionId).catch(() => {
    // The run already ended.
  })
}

/** Restart shell: a new process; variables and results are lost. */
export async function restartShell(tabId: string): Promise<void> {
  const sessionId = getShellTab(tabId).session?.id
  if (!sessionId) return
  // The pending run, if any, is dropped: its response would only say "restarted".
  updateShellTab(tabId, (s) => ({ ...s, status: 'starting', run: null }))
  try {
    await window.api.shell.restart(sessionId)
    updateShellTab(tabId, sessionRestarted)
  } catch (error) {
    updateShellTab(tabId, (s) => sessionFailed(s, toOperationError(error)))
  }
}

/** Sends the tab's lock state to its session (read-only guard and time limit). */
export async function syncShellLock(tabId: string, locked: boolean): Promise<void> {
  const session = getShellTab(tabId).session
  if (!session || session.locked === locked) return
  try {
    const response = await window.api.shell.setLocked({ sessionId: session.id, locked })
    updateShellTab(tabId, (s) =>
      lockChanged(s, session.id, locked, response.readOnly, response.timeLimitMs)
    )
  } catch {
    // The session is gone; the next run reports it.
  }
}

/**
 * Completions from the shell runtime (mongosh's autocompleter: shell commands, `db.`
 * methods, collection names, cursor methods). Empty while a run is in progress or the
 * session is not ready; never rejects.
 */
export async function completeShellCode(tabId: string, code: string): Promise<ShellCompletion[]> {
  const session = getShellTab(tabId).session
  if (!session) return []
  try {
    return await window.api.shell.complete({ sessionId: session.id, code })
  } catch {
    return []
  }
}
