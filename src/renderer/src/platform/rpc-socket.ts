/**
 * The browser side of the server-mode WebSocket (features/server-mode.md, "Transport"):
 * invokes with ids mapped to pending promises, events dispatched to listeners, reconnects
 * with exponential backoff and jitter, and the end of the session.
 */
import type { EventChannel, InvokeChannel } from '@shared/ipc-contract'
import { SERVER_WS_MAX_FRAME, type InvokeFrame, type ServerFrame } from '@shared/server-protocol'
import { IPC_ERROR_CODES, isIpcError, type IpcError } from '@shared/types/ipc'
import { isSessionEndCode, SERVER_ERROR_CODES, serverError } from './errors'

/** `connecting`: first attempt; `reconnecting`: the socket dropped and is being re-opened;
 * `offline`: several attempts failed (it keeps retrying at the longest delay). */
export type SocketState = 'connecting' | 'connected' | 'reconnecting' | 'offline'

export type SessionEndReason = 'signedOut' | 'expired'

/** The part of the DOM WebSocket used here (a fake in tests). */
export interface WebSocketLike {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((event: unknown) => void) | null
  onclose: ((event: { code: number }) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
}

export interface BackoffOptions {
  /** Delay before the first retry, in ms. */
  baseMs: number
  /** Longest delay between retries, in ms. */
  maxMs: number
  /** Failed attempts in a row after which the state becomes `offline`. */
  offlineAfter: number
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 30_000, offlineAfter: 5 }

/** Close code a server may use to say "no valid session" (the upgrade itself has no body). */
export const CLOSE_CODE_UNAUTHENTICATED = 4401

export interface RpcSocketOptions {
  url: string
  createSocket: (url: string) => WebSocketLike
  backoff?: BackoffOptions
  /** Jitter source in [0, 1). */
  random?: () => number
  onStateChange?: (state: SocketState) => void
  onSessionEnded?: (reason: SessionEndReason) => void
  /**
   * Asked after a reconnect attempt failed before the socket opened (a refused upgrade is
   * invisible to the page): resolves true when the session is gone.
   */
  checkSessionGone?: () => Promise<boolean>
}

/** Delay before retry number `attempt` (0-based): exponential, capped, with jitter (50–100 %). */
export function backoffDelay(attempt: number, options: BackoffOptions, random: number): number {
  const full = Math.min(options.maxMs, options.baseMs * 2 ** attempt)
  return Math.round(full / 2 + (full / 2) * random)
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: IpcError) => void
}

const OPEN = 1

type Listener = (payload: unknown) => void

export class RpcSocket {
  private socket: WebSocketLike | null = null
  private nextId = 1
  /** Calls sent on the current socket, waiting for their result. */
  private readonly inFlight = new Map<number, Pending>()
  /** Calls made while the socket is not open: sent as soon as it opens. */
  private queue: { frame: InvokeFrame; pending: Pending }[] = []
  private readonly listeners = new Map<string, Set<Listener>>()
  private readonly reconnectedListeners = new Set<() => void>()
  private stateValue: SocketState = 'connecting'
  private failedAttempts = 0
  private everConnected = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private ended = false
  private readonly backoff: BackoffOptions
  private readonly random: () => number

  constructor(private readonly options: RpcSocketOptions) {
    this.backoff = options.backoff ?? DEFAULT_BACKOFF
    this.random = options.random ?? Math.random
  }

  get state(): SocketState {
    return this.stateValue
  }

  /** Opens the socket (idempotent). */
  start(): void {
    if (this.socket || this.ended) return
    this.open()
  }

  /** Retries now instead of waiting for the backoff timer (e.g. the browser is online again). */
  retryNow(): void {
    if (this.ended || this.stateValue === 'connected' || this.stateValue === 'connecting') return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.socket) this.open()
  }

  /** Stops for good: closes the socket and fails every call. */
  stop(): void {
    this.ended = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onclose = null
      socket.close()
    }
    this.failAll('Stopped')
  }

  /**
   * Calls a channel. Rejects with a plain `IpcError` object (like the preload), not an
   * `Error`, so every caller reads `code` the same way in both runtimes.
   */
  invoke(channel: InvokeChannel, request?: unknown): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const pending: Pending = { resolve, reject }
      if (this.ended) {
        pending.reject(serverError(SERVER_ERROR_CODES.disconnected, 'The session ended'))
        return
      }
      const frame: InvokeFrame = { type: 'invoke', id: this.nextId++, channel }
      if (request !== undefined) frame.request = request
      if (this.socket?.readyState === OPEN && this.stateValue === 'connected') {
        this.send(frame, pending)
      } else if (this.stateValue === 'offline') {
        pending.reject(serverError(SERVER_ERROR_CODES.disconnected, 'The server cannot be reached'))
      } else {
        this.queue.push({ frame, pending })
      }
    })
  }

  subscribe(channel: EventChannel, listener: Listener): () => void {
    let set = this.listeners.get(channel)
    if (!set) {
      set = new Set()
      this.listeners.set(channel, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  /** Called after the socket re-opened following a drop (events may have been missed). */
  onReconnected(listener: () => void): () => void {
    this.reconnectedListeners.add(listener)
    return () => {
      this.reconnectedListeners.delete(listener)
    }
  }

  private setState(state: SocketState): void {
    if (state === this.stateValue) return
    this.stateValue = state
    this.options.onStateChange?.(state)
  }

  private open(): void {
    let socket: WebSocketLike
    try {
      socket = this.options.createSocket(this.options.url)
    } catch {
      this.onAttemptFailed()
      return
    }
    this.socket = socket
    let opened = false
    socket.onopen = () => {
      opened = true
      const reconnected = this.everConnected
      this.everConnected = true
      this.failedAttempts = 0
      this.setState('connected')
      const queued = this.queue
      this.queue = []
      for (const { frame, pending } of queued) this.send(frame, pending)
      if (reconnected) this.reconnectedListeners.forEach((listener) => listener())
    }
    socket.onmessage = (event) => this.onMessage(event.data)
    socket.onerror = () => {
      // A close event always follows; it decides what to do.
    }
    socket.onclose = (event) => {
      if (this.socket !== socket) return
      this.socket = null
      this.failInFlight()
      if (this.ended) return
      if (event.code === CLOSE_CODE_UNAUTHENTICATED) {
        this.endSession('expired')
        return
      }
      if (opened) {
        this.setState('reconnecting')
        this.schedule()
      } else {
        this.onAttemptFailed()
      }
    }
  }

  private onAttemptFailed(): void {
    this.failedAttempts += 1
    if (this.failedAttempts >= this.backoff.offlineAfter) {
      this.setState('offline')
      this.failQueued()
    } else if (this.stateValue !== 'connecting') {
      this.setState('reconnecting')
    }
    const check = this.options.checkSessionGone
    if (check) {
      void check()
        .then((gone) => {
          if (gone) this.endSession('expired')
        })
        .catch(() => {
          // Unknown: keep retrying.
        })
    }
    this.schedule()
  }

  private schedule(): void {
    if (this.ended || this.timer) return
    const delay = backoffDelay(this.failedAttempts, this.backoff, this.random())
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.ended && !this.socket) this.open()
    }, delay)
  }

  private send(frame: InvokeFrame, pending: Pending): void {
    const text = JSON.stringify(frame)
    if (text.length > SERVER_WS_MAX_FRAME) {
      pending.reject(serverError(SERVER_ERROR_CODES.tooLarge, 'Request too large'))
      return
    }
    this.inFlight.set(frame.id, pending)
    try {
      this.socket?.send(text)
    } catch {
      this.inFlight.delete(frame.id)
      pending.reject(serverError(SERVER_ERROR_CODES.disconnected, 'Send failed'))
    }
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') return
    let frame: ServerFrame
    try {
      frame = JSON.parse(data) as ServerFrame
    } catch {
      return
    }
    switch (frame.type) {
      case 'result': {
        const pending = this.inFlight.get(frame.id)
        if (!pending) return
        this.inFlight.delete(frame.id)
        const result = frame.result
        if (result.ok) {
          pending.resolve(result.value)
          return
        }
        const error: IpcError = isIpcError(result.error)
          ? result.error
          : serverError(IPC_ERROR_CODES.internal, 'Internal error')
        pending.reject(error)
        if (isSessionEndCode(error.code)) this.endSession('expired')
        return
      }
      case 'event': {
        this.listeners.get(frame.channel)?.forEach((listener) => listener(frame.payload))
        return
      }
      case 'sessionEnded':
        this.endSession(frame.reason)
        return
    }
  }

  private endSession(reason: SessionEndReason): void {
    if (this.ended) return
    this.stop()
    this.options.onSessionEnded?.(reason)
  }

  private failInFlight(): void {
    const pending = [...this.inFlight.values()]
    this.inFlight.clear()
    for (const p of pending) {
      p.reject(serverError(SERVER_ERROR_CODES.disconnected, 'Connection to the server lost'))
    }
  }

  private failQueued(): void {
    const queued = this.queue
    this.queue = []
    for (const { pending } of queued) {
      pending.reject(serverError(SERVER_ERROR_CODES.disconnected, 'The server cannot be reached'))
    }
  }

  private failAll(message: string): void {
    this.failInFlight()
    const queued = this.queue
    this.queue = []
    for (const { pending } of queued) {
      pending.reject(serverError(SERVER_ERROR_CODES.disconnected, message))
    }
  }
}
