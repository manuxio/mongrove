import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { CurrentUser } from '@shared/types/auth'
import { cookieOf } from '../http/request'

/** The session cookie over plain HTTP (`MONGROVE_COOKIE_SECURE=false`). */
export const SESSION_COOKIE = 'mongrove_sid'
/**
 * The session cookie with Secure cookies: the `__Host-` prefix makes browsers accept it only
 * from this origin over HTTPS, with `Path=/` and no `Domain`, so a sibling subdomain cannot
 * plant one. A cookie of the other name is ignored (the user signs in again).
 */
export const SECURE_SESSION_COOKIE = '__Host-mongrove_sid'
/** With a backend, a cached session is checked again at most this often (default 5 s). */
export const SESSION_RECHECK_MS = 5 * 1000

/** The name of the session cookie. */
export function sessionCookieName(secure: boolean): string {
  return secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE
}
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
   * Never logged; with a shared state database, stored encrypted with the server key.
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

/**
 * Where sessions are shared between replicas (features/server-replicas.md). Without one,
 * sessions live in this process only (one replica; they end with a restart).
 */
export interface SessionBackend {
  /** Stores a new session (or replaces it). `expiresAt` is when it expires at the latest. */
  save(session: Session, expiresAt: number): Promise<void>
  /** A stored session, as a new object; undefined if unknown. */
  load(id: string): Promise<Session | undefined>
  /** Records activity. */
  touch(id: string, lastSeenAt: number, expiresAt: number): Promise<void>
  remove(id: string): Promise<void>
  /** Removes every session of `sub` except `exceptId`; returns how many. */
  removeOf(sub: string, exceptId?: string): Promise<number>
  /** Of `ids`, the sessions that still exist, with their last activity. */
  existing(ids: readonly string[]): Promise<Map<string, number>>
  /** Remembers which connections the session's user had open (to reopen them elsewhere). */
  setOpenConnection(id: string, connectionId: string, open: boolean): Promise<void>
  openConnections(id: string): Promise<string[]>
}

export interface SessionStoreOptions {
  idleMs?: number
  absoluteMs?: number
  now?: () => number
  /** Shared storage (several replicas); absent = in memory. */
  backend?: SessionBackend
  /**
   * Called for a session loaded from the backend (signed in on another replica), before it
   * is used: refreshes its user's admin status and groups.
   */
  onLoad?: (session: Session) => void
  /** With a backend, activity is written at most this often per session (default 1 min). */
  touchWriteMs?: number
  /**
   * With a backend, how often a cached session is checked again on use (default 5 s), so a
   * sign-out or a revocation on another replica applies quickly.
   */
  recheckMs?: number
  /** Secure cookies: the session cookie is `__Host-mongrove_sid`. */
  cookieSecure?: boolean
}

const TOUCH_WRITE_MS = 60 * 1000

/**
 * Server-side sessions. A session expires after `idleMs` without activity or `absoluteMs`
 * after sign-in, whichever comes first. Listeners are told when a session ends, so its
 * sockets can be closed.
 *
 * Without a backend, sessions live in memory (one replica). With one (a shared state
 * database), this store is a cache: unknown ids are looked up in the backend (the session may
 * come from another replica), and `sweep` checks that cached sessions still exist there, so
 * a sign-out on one replica closes the sockets on the others within one sweep interval.
 */
export class SessionStore {
  private readonly sessions = new Map<string, Session>()
  /** Session id → last activity written to the backend. */
  private readonly written = new Map<string, number>()
  private readonly listeners = new Set<SessionEndListener>()
  private readonly idleMs: number
  private readonly absoluteMs: number
  private readonly now: () => number
  private readonly backend: SessionBackend | undefined
  private readonly onLoad: ((session: Session) => void) | undefined
  private readonly touchWriteMs: number
  private readonly recheckMs: number
  /** Session id → when the backend last confirmed it exists. */
  private readonly checked = new Map<string, number>()
  /** The name of the session cookie. */
  readonly cookieName: string
  private sweeper: ReturnType<typeof setInterval> | undefined
  private sweeping: Promise<void> | undefined

  constructor(options: SessionStoreOptions = {}) {
    this.idleMs = options.idleMs ?? SESSION_IDLE_MS
    this.absoluteMs = options.absoluteMs ?? SESSION_ABSOLUTE_MS
    this.now = options.now ?? (() => Date.now())
    this.backend = options.backend
    this.onLoad = options.onLoad
    this.touchWriteMs = options.touchWriteMs ?? TOUCH_WRITE_MS
    this.recheckMs = options.recheckMs ?? SESSION_RECHECK_MS
    this.cookieName = sessionCookieName(options.cookieSecure === true)
  }

  /** The session id in the request's cookie (not checked). */
  idOf(request: IncomingMessage): string | undefined {
    return cookieOf(request, this.cookieName)
  }

  /** True when sessions are shared with other replicas. */
  get shared(): boolean {
    return this.backend !== undefined
  }

  /** Periodically ends expired sessions (and closes their sockets through the listeners). */
  startSweeping(intervalMs = SWEEP_INTERVAL_MS): void {
    this.stopSweeping()
    this.sweeper = setInterval(() => {
      this.sweeping ??= this.sweep()
        .catch((error: unknown) => {
          console.error('[sessions] sweep failed', error)
        })
        .finally(() => {
          this.sweeping = undefined
        })
    }, intervalMs)
    this.sweeper.unref()
  }

  stopSweeping(): void {
    if (this.sweeper !== undefined) clearInterval(this.sweeper)
    this.sweeper = undefined
  }

  async create(
    user: CurrentUser,
    claimGroups: readonly string[] = [],
    extra: { idToken?: string; consentAfterSignIn?: boolean } = {}
  ): Promise<Session> {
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
    if (extra.consentAfterSignIn === true) session.consentAfterSignIn = true
    if (this.backend) {
      await this.backend.save(session, this.expiresAt(session))
      this.written.set(id, at)
      this.checked.set(id, at)
    }
    this.sessions.set(id, session)
    return session
  }

  /** The live session with this id, or undefined (unknown or expired: expired ones end). */
  async get(id: string | undefined): Promise<Session | undefined> {
    if (id === undefined || !SESSION_ID_PATTERN.test(id)) return undefined
    let session = this.sessions.get(id)
    if (!session && this.backend) {
      const loaded = await this.backend.load(id)
      // Loaded meanwhile by a concurrent request: keep the first object (sockets share it).
      session = this.sessions.get(id)
      if (!session && loaded) {
        this.onLoad?.(loaded)
        this.sessions.set(id, loaded)
        this.written.set(id, loaded.lastSeenAt)
        this.checked.set(id, this.now())
        session = loaded
      }
    } else if (
      session &&
      this.backend &&
      this.now() - (this.checked.get(id) ?? 0) >= this.recheckMs
    ) {
      // Cached: still there? (Signed out, or revoked, on another replica.)
      this.checked.set(id, this.now())
      const lastSeenAt = (await this.backend.existing([id])).get(id)
      if (lastSeenAt === undefined) {
        this.endLocally(session, this.isExpired(session) ? 'expired' : 'signedOut')
        return undefined
      }
      if (lastSeenAt > session.lastSeenAt) session.lastSeenAt = lastSeenAt
    }
    if (!session) return undefined
    if (this.isExpired(session) && this.backend) await this.refreshActivity([session])
    if (this.isExpired(session)) {
      await this.end(session, 'expired')
      return undefined
    }
    return session
  }

  /** Like `get`, and records activity (pushes the idle timeout back). */
  async touch(id: string | undefined): Promise<Session | undefined> {
    const session = await this.get(id)
    if (!session) return undefined
    const at = this.now()
    session.lastSeenAt = at
    if (this.backend && at - (this.written.get(session.id) ?? 0) >= this.touchWriteMs) {
      this.written.set(session.id, at)
      await this.backend.touch(session.id, at, this.expiresAt(session)).catch((error: unknown) => {
        console.error('[sessions] cannot record the activity', error)
      })
    }
    return session
  }

  async destroy(id: string | undefined, reason: SessionEndReason = 'signedOut'): Promise<void> {
    if (id === undefined || !SESSION_ID_PATTERN.test(id)) return
    const session = this.sessions.get(id)
    if (session) return this.end(session, reason)
    await this.backend?.remove(id)
  }

  /**
   * Ends every expired session. With a backend, also ends the cached sessions that no longer
   * exist there (signed out, or ended, on another replica).
   */
  async sweep(): Promise<void> {
    const cached = [...this.sessions.values()]
    if (this.backend && cached.length > 0) {
      const existing = await this.backend.existing(cached.map((session) => session.id))
      for (const session of cached) {
        const lastSeenAt = existing.get(session.id)
        if (lastSeenAt === undefined) {
          this.endLocally(session, this.isExpired(session) ? 'expired' : 'signedOut')
        } else if (lastSeenAt > session.lastSeenAt) {
          session.lastSeenAt = lastSeenAt
        }
      }
    }
    for (const session of [...this.sessions.values()]) {
      if (this.isExpired(session)) await this.end(session, 'expired')
    }
  }

  /** Sessions of one user known to this replica (e.g. to refresh their sockets). */
  sessionsOf(sub: string): Session[] {
    return [...this.sessions.values()].filter((session) => session.user.sub === sub)
  }

  /**
   * Ends every session of one user except `exceptId` (e.g. after a password change, the
   * session that made it stays), on every replica. Returns how many ended.
   */
  async endSessionsOf(sub: string, exceptId?: string): Promise<number> {
    let ended = 0
    for (const session of this.sessionsOf(sub)) {
      if (session.id === exceptId) continue
      this.endLocally(session, 'signedOut')
      ended++
    }
    if (this.backend) ended = Math.max(ended, await this.backend.removeOf(sub, exceptId))
    return ended
  }

  /** Records that the session's user opened (or closed) a connection. */
  async rememberConnection(id: string, connectionId: string, open: boolean): Promise<void> {
    await this.backend?.setOpenConnection(id, connectionId, open)
  }

  /** Connections the session's user had open (on any replica); empty without a backend. */
  async rememberedConnections(id: string): Promise<string[]> {
    return this.backend ? this.backend.openConnections(id) : []
  }

  /** Sessions cached by this replica. */
  get size(): number {
    return this.sessions.size
  }

  onEnd(listener: SessionEndListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private expiresAt(session: Session): number {
    return Math.min(session.lastSeenAt + this.idleMs, session.createdAt + this.absoluteMs)
  }

  private isExpired(session: Session): boolean {
    const at = this.now()
    return at - session.lastSeenAt >= this.idleMs || at - session.createdAt >= this.absoluteMs
  }

  /** Takes the latest activity recorded by other replicas. */
  private async refreshActivity(sessions: Session[]): Promise<void> {
    if (!this.backend) return
    const existing = await this.backend.existing(sessions.map((session) => session.id))
    for (const session of sessions) {
      const lastSeenAt = existing.get(session.id)
      if (lastSeenAt !== undefined && lastSeenAt > session.lastSeenAt) {
        session.lastSeenAt = lastSeenAt
      }
    }
  }

  /** Ends a session here and in the backend. */
  private async end(session: Session, reason: SessionEndReason): Promise<void> {
    if (!this.endLocally(session, reason)) return
    await this.backend?.remove(session.id).catch((error: unknown) => {
      console.error('[sessions] cannot remove a session', error)
    })
  }

  /** Forgets a session in this replica and tells the listeners. False if unknown. */
  private endLocally(session: Session, reason: SessionEndReason): boolean {
    if (!this.sessions.delete(session.id)) return false
    this.written.delete(session.id)
    this.checked.delete(session.id)
    for (const listener of [...this.listeners]) {
      try {
        listener(session, reason)
      } catch (error) {
        console.error('[sessions] end listener failed', error)
      }
    }
    return true
  }
}
