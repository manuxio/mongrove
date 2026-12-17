import { randomBytes } from 'node:crypto'
import type { CurrentUser } from '@shared/types/auth'

export const SESSION_COOKIE = 'mongrove_sid'
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000
export const SESSION_ABSOLUTE_MS = 24 * 60 * 60 * 1000
const SWEEP_INTERVAL_MS = 60 * 1000
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

export interface Session {
  /** 256-bit random id, base64url. Never log it. */
  id: string
  /**
   * The signed-in user. `isAdmin` and `groups` are kept up to date when access changes
   * (sockets share this object).
   */
  user: CurrentUser
  /** The `groups` claim received at sign-in (also recorded on the known user). */
  claimGroups: string[]
  /**
   * OIDC only: the ID token, kept in memory as the `id_token_hint` of RP-initiated logout.
   * Never logged, never written to disk.
   */
  idToken?: string
  /**
   * Set by an OIDC sign-in that returns to the MCP authorization endpoint: the consent page
   * is shown once even for a client the user already allowed (the browser arrives from the
   * identity provider's pages).
   */
  consentAfterSignIn?: boolean
  createdAt: number
  lastSeenAt: number
}

export type SessionEndReason = 'signedOut' | 'expired'
export type SessionEndListener = (session: Session, reason: SessionEndReason) => void

export interface SessionStoreOptions {
  idleMs?: number
  absoluteMs?: number
  now?: () => number
}

/**
 * Server-side sessions, in memory (one replica, features/server-mode.md "Limits"). A session
 * expires after `idleMs` without activity or `absoluteMs` after sign-in, whichever comes
 * first. Listeners are told when a session ends, so its sockets can be closed.
 */
export class SessionStore {
  private readonly sessions = new Map<string, Session>()
  private readonly listeners = new Set<SessionEndListener>()
  private readonly idleMs: number
  private readonly absoluteMs: number
  private readonly now: () => number
  private sweeper: ReturnType<typeof setInterval> | undefined

  constructor(options: SessionStoreOptions = {}) {
    this.idleMs = options.idleMs ?? SESSION_IDLE_MS
    this.absoluteMs = options.absoluteMs ?? SESSION_ABSOLUTE_MS
    this.now = options.now ?? (() => Date.now())
  }

  /** Periodically ends expired sessions (and closes their sockets through the listeners). */
  startSweeping(intervalMs = SWEEP_INTERVAL_MS): void {
    this.stopSweeping()
    this.sweeper = setInterval(() => this.sweep(), intervalMs)
    this.sweeper.unref()
  }

  stopSweeping(): void {
    if (this.sweeper !== undefined) clearInterval(this.sweeper)
    this.sweeper = undefined
  }

  create(
    user: CurrentUser,
    claimGroups: readonly string[] = [],
    extra: { idToken?: string } = {}
  ): Session {
    const id = randomBytes(32).toString('base64url')
    const at = this.now()
    const session: Session = {
      id,
      user: { ...user, ...(user.groups ? { groups: [...user.groups] } : {}) },
      claimGroups: [...claimGroups],
      createdAt: at,
      lastSeenAt: at
    }
    if (extra.idToken !== undefined) session.idToken = extra.idToken
    this.sessions.set(id, session)
    return session
  }

  /** The live session with this id, or undefined (unknown or expired: expired ones end). */
  get(id: string | undefined): Session | undefined {
    if (id === undefined || !SESSION_ID_PATTERN.test(id)) return undefined
    const session = this.sessions.get(id)
    if (!session) return undefined
    if (this.isExpired(session)) {
      this.end(session, 'expired')
      return undefined
    }
    return session
  }

  /** Like `get`, and records activity (pushes the idle timeout back). */
  touch(id: string | undefined): Session | undefined {
    const session = this.get(id)
    if (session) session.lastSeenAt = this.now()
    return session
  }

  destroy(id: string | undefined, reason: SessionEndReason = 'signedOut'): void {
    if (id === undefined) return
    const session = this.sessions.get(id)
    if (session) this.end(session, reason)
  }

  /** Ends every expired session. */
  sweep(): void {
    for (const session of [...this.sessions.values()]) {
      if (this.isExpired(session)) this.end(session, 'expired')
    }
  }

  /** Sessions of one user (e.g. to refresh their sockets). */
  sessionsOf(sub: string): Session[] {
    return [...this.sessions.values()].filter((session) => session.user.sub === sub)
  }

  /**
   * Ends every session of one user except `exceptId` (e.g. after a password change, the
   * session that made it stays). Returns how many ended.
   */
  endSessionsOf(sub: string, exceptId?: string): number {
    let ended = 0
    for (const session of this.sessionsOf(sub)) {
      if (session.id === exceptId) continue
      this.end(session, 'signedOut')
      ended++
    }
    return ended
  }

  get size(): number {
    return this.sessions.size
  }

  onEnd(listener: SessionEndListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private isExpired(session: Session): boolean {
    const at = this.now()
    return at - session.lastSeenAt >= this.idleMs || at - session.createdAt >= this.absoluteMs
  }

  private end(session: Session, reason: SessionEndReason): void {
    if (!this.sessions.delete(session.id)) return
    for (const listener of [...this.listeners]) {
      try {
        listener(session, reason)
      } catch (error) {
        console.error('[sessions] end listener failed', error)
      }
    }
  }
}
