/**
 * SmartShell sessions (features/smartshell.md): one worker process per shell tab.
 *
 * - Each session belongs to an owner (a window in the desktop app, a browser tab's socket in
 *   server mode); only the owner can drive it, and its output events go only to the owner.
 * - One evaluation at a time per session.
 * - Stop asks the worker to interrupt; if the run has not ended after the grace period, the
 *   worker is killed and started again (the session state is lost: `shell:notice.restarted`).
 * - A worker that dies (crash, out of memory) is started again the same way.
 */
import { randomUUID } from 'node:crypto'
import type { ClientSettings } from '../connections/client-options'
import { IpcRequestError } from '../../ipc/errors'
import {
  MAX_SHELL_PRINTED_TEXT_PER_RUN,
  MAX_SHELL_PRINTED_VALUES_PER_RUN,
  SHELL_ERROR_CODES,
  SHELL_INTERRUPT_GRACE_MS,
  SHELL_NOTICES,
  type ShellCompletion,
  type ShellEvaluateResponse,
  type ShellOutputEvent,
  type ShellSetLockedResponse,
  type ShellStartResponse
} from '@shared/types/shell'
import type { GuardState } from './read-only-guard'
import type { WorkerChannel, WorkerInit, WorkerLauncher, WorkerToMain } from './worker-protocol'

export interface ShellOwner {
  /** Identifies the window or socket; events for the session go to it. */
  key: string
  /** Server mode: the user's `sub` (to close a user's shells when access is revoked). */
  sub?: string
}

export interface ShellServiceDeps {
  launch: WorkerLauncher
  /** Driver settings for the worker's own client; throws when the connection is not open. */
  clientSettings(connectionId: string, appName: string): Promise<ClientSettings>
  /** Documents per cursor batch (the page size of the settings). */
  batchSize(): number
  /** The time limit of read-only shells (settings), in ms; 0 = none. */
  lockedTimeLimitMs(): number
  /** False in server mode. */
  allowNewConnections: boolean
  /** True when the owner may only read this connection (server mode, read-only access). */
  forcedReadOnly?(owner: ShellOwner, connectionId: string): boolean
  emit(ownerKey: string, event: ShellOutputEvent): void
  runtimeVersion: string
  /** Where failed starts are reported (server mode: the server's log). */
  log?(message: string): void
  /** Grace period of Stop before the worker is killed; tests shorten it. */
  graceMs?: number
  /** Time allowed for a worker to connect. */
  startTimeoutMs?: number
}

interface PendingEval {
  id: number
  runId: string
  resolve(response: ShellEvaluateResponse): void
  started: number
  /** Output forwarded so far (the worker enforces the same limits; main does not trust it). */
  printedValues: number
  printedText: number
  /** True once the output limit was reached: the rest of the run's output is dropped. */
  outputCut: boolean
}

interface Session {
  id: string
  owner: ShellOwner
  connectionId: string
  database: string
  locked: boolean
  channel: WorkerChannel | null
  /** Resolves when the current worker is ready; rejects when it cannot start. */
  ready: Promise<void> | null
  nextId: number
  pending: PendingEval | null
  completions: Map<number, (items: ShellCompletion[]) => void>
  graceTimer: ReturnType<typeof setTimeout> | null
  closed: boolean
}

const DEFAULT_START_TIMEOUT_MS = 30_000

/** A driver message as one log line, without credentials of a connection string. */
function logLine(message: string): string {
  return message
    .replace(/\/\/[^\s/]*@/g, '//***@')
    .replace(/\s+/g, ' ')
    .slice(0, 500)
}

export class ShellService {
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly deps: ShellServiceDeps) {}

  private guardOf(session: Session): GuardState {
    const readOnly =
      session.locked || (this.deps.forcedReadOnly?.(session.owner, session.connectionId) ?? false)
    return {
      readOnly,
      timeLimitMs: readOnly ? this.deps.lockedTimeLimitMs() : 0,
      allowNewConnections: this.deps.allowNewConnections
    }
  }

  private require(owner: ShellOwner, sessionId: string): Session {
    const session = this.sessions.get(sessionId)
    if (!session || session.owner.key !== owner.key || session.closed) {
      throw new IpcRequestError(SHELL_ERROR_CODES.notFound, 'Shell session not found')
    }
    return session
  }

  async start(
    owner: ShellOwner,
    request: { connectionId: string; database: string; locked: boolean }
  ): Promise<ShellStartResponse> {
    const session: Session = {
      id: randomUUID(),
      owner,
      connectionId: request.connectionId,
      database: request.database,
      locked: request.locked,
      channel: null,
      ready: null,
      nextId: 1,
      pending: null,
      completions: new Map(),
      graceTimer: null,
      closed: false
    }
    this.sessions.set(session.id, session)
    try {
      await this.spawn(session)
    } catch (error) {
      this.dispose(session)
      throw error
    }
    const guard = this.guardOf(session)
    return {
      sessionId: session.id,
      runtimeVersion: this.deps.runtimeVersion,
      readOnly: guard.readOnly,
      timeLimitMs: guard.timeLimitMs
    }
  }

  /** Starts a worker for the session and waits until it is connected. */
  private spawn(session: Session): Promise<void> {
    const ready = this.launchWorker(session)
    session.ready = ready
    ready.catch(() => {
      if (session.ready === ready) session.ready = null
    })
    return ready
  }

  private async launchWorker(session: Session): Promise<void> {
    const settings = await this.deps.clientSettings(
      session.connectionId,
      `mongrove-shell-${session.id}`
    )
    const init: WorkerInit = {
      uri: settings.uri,
      options: settings.options,
      ...(settings.callbacks ? { auth: settings.callbacks } : {}),
      database: session.database,
      guard: this.guardOf(session),
      batchSize: this.deps.batchSize()
    }
    const channel = this.deps.launch()
    session.channel = channel
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        fail(SHELL_ERROR_CODES.startTimeout, 'The shell did not start in time')
      }, this.deps.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS)
      const fail = (code: string, message: string): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        channel.kill()
        if (session.channel === channel) session.channel = null
        if (!session.closed) {
          this.deps.log?.(
            `[shell] cannot start a shell on connection ${session.connectionId}: ${logLine(message)}`
          )
        }
        reject(new IpcRequestError(code, message))
      }
      channel.onMessage((message) => {
        if (!settled) {
          if (message.t === 'ready') {
            settled = true
            clearTimeout(timer)
            resolve()
          } else if (message.t === 'initError') {
            fail(SHELL_ERROR_CODES.startFailed, message.message)
          }
          return
        }
        this.onWorkerMessage(session, channel, message)
      })
      channel.onExit(() => {
        if (!settled) {
          fail(SHELL_ERROR_CODES.processExited, 'The shell process exited')
          return
        }
        this.onWorkerExit(session, channel)
      })
      channel.send({ t: 'init', init })
    })
  }

  private onWorkerMessage(session: Session, channel: WorkerChannel, message: WorkerToMain): void {
    if (session.channel !== channel) return
    switch (message.t) {
      case 'print': {
        const pending = session.pending
        if (!pending || pending.id !== message.id || pending.outputCut) return
        pending.printedValues += message.values.length
        for (const value of message.values) pending.printedText += value.text.length
        if (
          pending.printedValues > MAX_SHELL_PRINTED_VALUES_PER_RUN ||
          pending.printedText > MAX_SHELL_PRINTED_TEXT_PER_RUN
        ) {
          pending.outputCut = true
          this.deps.emit(session.owner.key, {
            sessionId: session.id,
            runId: pending.runId,
            kind: 'notice',
            code: SHELL_NOTICES.outputLimit
          })
          return
        }
        this.deps.emit(session.owner.key, {
          sessionId: session.id,
          runId: pending.runId,
          kind: 'print',
          values: message.values
        })
        return
      }
      case 'result': {
        const pending = session.pending
        if (!pending || pending.id !== message.id) return
        session.pending = null
        this.clearGrace(session)
        session.database = message.response.database || session.database
        pending.resolve(message.response)
        return
      }
      case 'completions': {
        const resolve = session.completions.get(message.id)
        session.completions.delete(message.id)
        resolve?.(message.items)
        return
      }
      default:
        return
    }
  }

  /** The worker died (killed by Stop, crash, out of memory): start a new one. */
  private onWorkerExit(session: Session, channel: WorkerChannel): void {
    if (session.channel !== channel) return
    session.channel = null
    session.ready = null
    this.clearGrace(session)
    const pending = session.pending
    session.pending = null
    for (const resolve of session.completions.values()) resolve([])
    session.completions.clear()
    if (session.closed) return
    if (pending) {
      pending.resolve({
        ok: false,
        error: {
          name: 'MongroveError',
          message: 'The shell was restarted',
          mongroveCode: SHELL_ERROR_CODES.restarted
        },
        database: session.database,
        durationMs: Math.round(performance.now() - pending.started)
      })
    }
    this.deps.emit(session.owner.key, {
      sessionId: session.id,
      runId: pending?.runId ?? '',
      kind: 'notice',
      code: SHELL_NOTICES.restarted
    })
    // Started again lazily by the next evaluation if this fails (connection closed…).
    this.spawn(session).catch(() => undefined)
  }

  private async ensureWorker(session: Session): Promise<WorkerChannel> {
    if (!session.ready) await this.spawn(session)
    else await session.ready
    if (!session.channel) {
      throw new IpcRequestError(SHELL_ERROR_CODES.processExited, 'The shell process is not running')
    }
    return session.channel
  }

  async evaluate(
    owner: ShellOwner,
    request: { sessionId: string; runId: string; code: string }
  ): Promise<ShellEvaluateResponse> {
    const session = this.require(owner, request.sessionId)
    if (session.pending) throw new IpcRequestError(SHELL_ERROR_CODES.busy, 'Shell is busy')
    // Reserve the session before awaiting, so two calls cannot both run.
    const started = performance.now()
    const id = session.nextId++
    let resolveRun!: (response: ShellEvaluateResponse) => void
    const done = new Promise<ShellEvaluateResponse>((resolve) => {
      resolveRun = resolve
    })
    session.pending = {
      id,
      runId: request.runId,
      resolve: resolveRun,
      started,
      printedValues: 0,
      printedText: 0,
      outputCut: false
    }
    let channel: WorkerChannel
    try {
      channel = await this.ensureWorker(session)
    } catch (error) {
      if (session.pending?.id === id) session.pending = null
      throw error
    }
    channel.send({ t: 'eval', id, code: request.code })
    return done
  }

  async complete(
    owner: ShellOwner,
    request: { sessionId: string; code: string }
  ): Promise<ShellCompletion[]> {
    const session = this.require(owner, request.sessionId)
    // Completions wait behind a running evaluation in the worker: skip them meanwhile.
    if (session.pending || !session.ready) return []
    const channel = await this.ensureWorker(session).catch(() => null)
    if (!channel) return []
    const id = session.nextId++
    return new Promise((resolve) => {
      session.completions.set(id, resolve)
      channel.send({ t: 'complete', id, code: request.code })
    })
  }

  setLocked(
    owner: ShellOwner,
    request: { sessionId: string; locked: boolean }
  ): ShellSetLockedResponse {
    const session = this.require(owner, request.sessionId)
    session.locked = request.locked
    const guard = this.guardOf(session)
    session.channel?.send({ t: 'guard', guard })
    return { readOnly: guard.readOnly, timeLimitMs: guard.timeLimitMs }
  }

  /** Re-sends the guard of every session (settings or access changed). */
  refreshGuards(): void {
    for (const session of this.sessions.values()) {
      session.channel?.send({ t: 'guard', guard: this.guardOf(session) })
    }
  }

  /** Stop: interrupt, then kill the worker if the run has not ended within the grace period. */
  interrupt(owner: ShellOwner, request: { sessionId: string }): void {
    const session = this.require(owner, request.sessionId)
    const channel = session.channel
    if (!session.pending || !channel || session.graceTimer) return
    channel.send({ t: 'interrupt' })
    session.graceTimer = setTimeout(() => {
      session.graceTimer = null
      if (session.pending && session.channel === channel) channel.kill()
    }, this.deps.graceMs ?? SHELL_INTERRUPT_GRACE_MS)
  }

  /** Restart shell: a new worker, the session state is lost. */
  async restart(owner: ShellOwner, request: { sessionId: string }): Promise<void> {
    const session = this.require(owner, request.sessionId)
    const channel = session.channel
    this.clearGrace(session)
    const pending = session.pending
    session.pending = null
    session.channel = null
    session.ready = null
    channel?.kill()
    pending?.resolve({
      ok: false,
      error: {
        name: 'MongroveError',
        message: 'The shell was restarted',
        mongroveCode: SHELL_ERROR_CODES.restarted
      },
      database: session.database,
      durationMs: Math.round(performance.now() - pending.started)
    })
    await this.spawn(session)
  }

  close(owner: ShellOwner, request: { sessionId: string }): void {
    const session = this.sessions.get(request.sessionId)
    if (!session || session.owner.key !== owner.key) return
    this.dispose(session)
  }

  /** Closes every session of a window or socket (it was closed). */
  closeOwner(ownerKey: string): void {
    for (const session of [...this.sessions.values()]) {
      if (session.owner.key === ownerKey) this.dispose(session)
    }
  }

  /** Closes every session of a connection (it was disconnected or deleted). */
  closeConnection(connectionId: string): void {
    for (const session of [...this.sessions.values()]) {
      if (session.connectionId === connectionId) this.dispose(session)
    }
  }

  /** Closes the sessions matching a predicate (server mode: access revoked). */
  closeWhere(predicate: (owner: ShellOwner, connectionId: string) => boolean): void {
    for (const session of [...this.sessions.values()]) {
      if (predicate(session.owner, session.connectionId)) this.dispose(session)
    }
  }

  closeAll(): void {
    for (const session of [...this.sessions.values()]) this.dispose(session)
  }

  /** Number of open sessions (tests and diagnostics). */
  get size(): number {
    return this.sessions.size
  }

  private clearGrace(session: Session): void {
    if (session.graceTimer) clearTimeout(session.graceTimer)
    session.graceTimer = null
  }

  private dispose(session: Session): void {
    if (session.closed) return
    session.closed = true
    this.sessions.delete(session.id)
    this.clearGrace(session)
    const channel = session.channel
    session.channel = null
    session.ready = null
    const pending = session.pending
    session.pending = null
    pending?.resolve({
      ok: false,
      error: {
        name: 'MongroveError',
        message: 'The shell was closed',
        mongroveCode: SHELL_ERROR_CODES.notFound
      },
      database: session.database,
      durationMs: Math.round(performance.now() - pending.started)
    })
    for (const resolve of session.completions.values()) resolve([])
    session.completions.clear()
    if (channel) {
      channel.send({ t: 'close' })
      // A worker that does not close by itself is killed.
      setTimeout(() => channel.kill(), 2000).unref?.()
    }
  }
}
