import type { EventChannel, EventPayload } from '@shared/ipc-contract'
import type { ServerFrame, SessionEndedFrame } from '@shared/server-protocol'
import type { CurrentUser } from '@shared/types/auth'

/** A connected browser tab, as the hub sees it (a WebSocket in production, a fake in tests). */
export interface ClientSocket {
  readonly id: number
  readonly sessionId: string
  readonly user: CurrentUser
  /** Language from the browser's Accept-Language at connection time, e.g. "it-IT". */
  readonly locale: string
  /** The window (browser tab session) this socket is attached to, once known. */
  windowId: number | undefined
  /**
   * When the tab last sent a frame (ms since epoch): write confirmations go to the user's
   * most recently active tab. Set at connection time.
   */
  lastActiveAt?: number
  send(frame: ServerFrame): void
  close(code: number, reason: string): void
}

/** WebSocket close code used when the session ends (application range 4000–4999). */
export const CLOSE_SESSION_ENDED = 4401
export const CLOSE_GOING_AWAY = 1001

/**
 * The live sockets, and the only way events reach them. Every event goes to an explicit set
 * of sockets (one user, one session, one socket); there is no broadcast to everybody, so a
 * user never receives another user's settings, statuses or access changes.
 */
export class SocketHub {
  private readonly sockets = new Map<number, ClientSocket>()
  private readonly listeners = new Set<() => void>()
  private counter = 0

  /** Calls `listener` after sockets are added or removed. Returns the unsubscriber. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private changed(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[ws] hub listener failed', error)
      }
    }
  }

  nextId(): number {
    return ++this.counter
  }

  add(socket: ClientSocket): void {
    this.sockets.set(socket.id, socket)
    this.changed()
  }

  remove(id: number): void {
    if (this.sockets.delete(id)) this.changed()
  }

  get(id: number): ClientSocket | undefined {
    return this.sockets.get(id)
  }

  all(): ClientSocket[] {
    return [...this.sockets.values()]
  }

  get size(): number {
    return this.sockets.size
  }

  /** The user's socket that sent a frame last (write confirmations go there). */
  mostRecentOf(sub: string): ClientSocket | undefined {
    let best: ClientSocket | undefined
    for (const socket of this.sockets.values()) {
      if (socket.user.sub !== sub) continue
      if (!best || (socket.lastActiveAt ?? 0) >= (best.lastActiveAt ?? 0)) best = socket
    }
    return best
  }

  /** Sends an event to one socket. */
  sendTo<E extends EventChannel>(socketId: number, channel: E, payload: EventPayload<E>): void {
    this.sockets.get(socketId)?.send({ type: 'event', channel, payload })
  }

  /** Sends an event to every socket of one user. */
  sendToUser<E extends EventChannel>(sub: string, channel: E, payload: EventPayload<E>): void {
    for (const socket of this.sockets.values()) {
      if (socket.user.sub === sub) socket.send({ type: 'event', channel, payload })
    }
  }

  /** Sends each socket its own payload (e.g. the connection list filtered for its user). */
  sendEach<E extends EventChannel>(
    channel: E,
    payloadFor: (socket: ClientSocket) => EventPayload<E> | undefined
  ): void {
    for (const socket of this.sockets.values()) {
      const payload = payloadFor(socket)
      if (payload !== undefined) socket.send({ type: 'event', channel, payload })
    }
  }

  /** Tells every socket of a session that it ended, and closes them. */
  endSession(sessionId: string, reason: SessionEndedFrame['reason']): void {
    for (const socket of [...this.sockets.values()]) {
      if (socket.sessionId !== sessionId) continue
      socket.send({ type: 'sessionEnded', reason })
      socket.close(CLOSE_SESSION_ENDED, reason)
      this.sockets.delete(socket.id)
    }
    this.changed()
  }

  closeAll(): void {
    for (const socket of [...this.sockets.values()]) {
      socket.close(CLOSE_GOING_AWAY, 'Server shutting down')
    }
    this.sockets.clear()
    this.changed()
  }
}
