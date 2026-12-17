/**
 * Rate limiting of local sign-in (features/local-auth.md, "Rate limiting"): a per-username
 * lockout (5 failures lock for 15 minutes, doubling up to 24 hours on repeated locks) and a
 * per-client-address cap (30 attempts in 10 minutes).
 */
import type { IncomingMessage } from 'node:http'

export const MAX_FAILED_ATTEMPTS = 5
export const BASE_LOCK_MS = 15 * 60 * 1000
export const MAX_LOCK_MS = 24 * 60 * 60 * 1000
export const ADDRESS_MAX_ATTEMPTS = 30
export const ADDRESS_WINDOW_MS = 10 * 60 * 1000

/** Failed attempts of one username (persisted with the account, in memory for unknown names). */
export interface LockoutState {
  failedAttempts: number
  /** Epoch ms; null when not locked. */
  lockedUntil: number | null
  /** Locks so far (since the last successful sign-in): each one doubles the next. */
  lockouts: number
}

export const NO_LOCKOUT: LockoutState = { failedAttempts: 0, lockedUntil: null, lockouts: 0 }

/** How long the `lockouts`-th lock lasts (0 = the first). */
export function lockDurationMs(lockouts: number): number {
  return Math.min(BASE_LOCK_MS * 2 ** Math.min(lockouts, 16), MAX_LOCK_MS)
}

export function isLocked(state: LockoutState, now: number): boolean {
  return state.lockedUntil !== null && state.lockedUntil > now
}

/** The state after one more failure: the fifth one locks. */
export function afterFailure(state: LockoutState, now: number): LockoutState {
  const failedAttempts = state.failedAttempts + 1
  if (failedAttempts < MAX_FAILED_ATTEMPTS) {
    return { ...state, failedAttempts }
  }
  return {
    failedAttempts: 0,
    lockedUntil: now + lockDurationMs(state.lockouts),
    lockouts: state.lockouts + 1
  }
}

/**
 * Counts attempts per key (client address): in memory (`AttemptWindow`), or shared between
 * replicas (state/mongo-rate-limit.ts).
 */
export interface AttemptLimiter {
  /** Records an attempt; false when the key already made too many in the window. */
  take(key: string, now: number): boolean | Promise<boolean>
}

/**
 * Failed attempts of usernames without an account (so they look like real ones): in memory
 * (`MemoryLockouts`), or shared between replicas.
 */
export interface UnknownLockouts {
  get(username: string): LockoutState | undefined | Promise<LockoutState | undefined>
  set(username: string, state: LockoutState, now: number): void | Promise<void>
  /** The last state this process saw (synchronous checks). */
  peek(username: string): LockoutState | undefined
}

/** In-memory `UnknownLockouts`, capped at about 10 000 usernames. */
export class MemoryLockouts implements UnknownLockouts {
  private readonly states = new Map<string, LockoutState>()

  get(username: string): LockoutState | undefined {
    return this.states.get(username)
  }

  peek(username: string): LockoutState | undefined {
    return this.states.get(username)
  }

  set(username: string, state: LockoutState, now: number): void {
    this.states.set(username, state)
    if (this.states.size > 10_000) {
      for (const [name, value] of this.states) {
        if (!isLocked(value, now) && value.failedAttempts === 0) this.states.delete(name)
      }
    }
  }
}

/** Sliding-window counter of attempts per key (client address). */
export class AttemptWindow implements AttemptLimiter {
  private readonly attempts = new Map<string, number[]>()

  constructor(
    private readonly max = ADDRESS_MAX_ATTEMPTS,
    private readonly windowMs = ADDRESS_WINDOW_MS
  ) {}

  /** Records an attempt; false when the key already made `max` attempts in the window. */
  take(key: string, now: number): boolean {
    const recent = (this.attempts.get(key) ?? []).filter((at) => at > now - this.windowMs)
    if (recent.length >= this.max) {
      this.attempts.set(key, recent)
      return false
    }
    recent.push(now)
    this.attempts.set(key, recent)
    if (this.attempts.size > 10_000) this.prune(now)
    return true
  }

  private prune(now: number): void {
    for (const [key, times] of this.attempts) {
      if (times.every((at) => at <= now - this.windowMs)) this.attempts.delete(key)
    }
  }
}

/**
 * The client's address. Behind a trusted proxy, the last `X-Forwarded-For` entry (the one
 * the proxy appended; earlier entries are client-controlled); otherwise the socket's.
 */
export function clientAddress(request: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = request.headers['x-forwarded-for']
    const raw = Array.isArray(header) ? header.join(',') : header
    const last = raw
      ?.split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .pop()
    if (last) return last
  }
  return request.socket.remoteAddress ?? 'unknown'
}
