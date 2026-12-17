/**
 * Timer of a tab's auto-refresh (features/auto-refresh.md), as plain logic: no React, no
 * IPC, so it is unit-tested with fake timers.
 *
 * - The next run starts `delay` ms after the previous one finished (never two at once).
 * - While paused (by the user or by any automatic reason) the countdown is frozen; it goes
 *   on with the time that was left when every reason ends.
 * - After an error the delay doubles (up to `MAX_BACKOFF_MS`, never below the interval);
 *   after `MAX_CONSECUTIVE_ERRORS` errors in a row the scheduler stops. A success restores
 *   the interval.
 */

export const MIN_INTERVAL_MS = 5_000
export const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000
export const MAX_BACKOFF_MS = 5 * 60 * 1000
export const MAX_CONSECUTIVE_ERRORS = 5

/** Outcome of one refresh. `skipped`: nothing was run (no result to refresh, superseded). */
export type RefreshOutcome<E> =
  { status: 'done' } | { status: 'error'; error: E } | { status: 'skipped' }

export type SchedulerStatus = 'off' | 'waiting' | 'running' | 'paused' | 'stopped'

export interface SchedulerState<E> {
  status: SchedulerStatus
  /** The chosen interval; null when off. */
  intervalMs: number | null
  /** Delay before the next run (the interval, or longer after errors). */
  delayMs: number
  /** When the next run starts (`waiting` only). */
  nextAt: number | null
  /** Time left before the next run, frozen while paused. */
  remainingMs: number | null
  /** Errors in a row. */
  errors: number
  lastSuccessAt: number | null
  /** Error of the last run, until a run succeeds. */
  lastError: E | null
  userPaused: boolean
  /** Automatic pause reasons currently true (tab hidden, typing, dialog…). */
  pauseReasons: readonly string[]
  /** Number of runs started since the scheduler was created (the refresh tick). */
  runs: number
}

export interface SchedulerClock {
  now: () => number
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

const DEFAULT_CLOCK: SchedulerClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)
}

export interface SchedulerOptions<E> {
  run: () => Promise<RefreshOutcome<E>>
  onChange?: (state: SchedulerState<E>) => void
  clock?: SchedulerClock
}

/** True when `ms` is an allowed interval (5 s to 24 h, whole milliseconds). */
export function isValidInterval(ms: unknown): ms is number {
  return (
    typeof ms === 'number' && Number.isInteger(ms) && ms >= MIN_INTERVAL_MS && ms <= MAX_INTERVAL_MS
  )
}

/** Delay before the next run after `errors` errors in a row. */
export function backoffDelay(intervalMs: number, errors: number): number {
  if (errors <= 0) return intervalMs
  return Math.max(intervalMs, Math.min(intervalMs * 2 ** errors, MAX_BACKOFF_MS))
}

export function initialSchedulerState<E>(): SchedulerState<E> {
  return {
    status: 'off',
    intervalMs: null,
    delayMs: 0,
    nextAt: null,
    remainingMs: null,
    errors: 0,
    lastSuccessAt: null,
    lastError: null,
    userPaused: false,
    pauseReasons: [],
    runs: 0
  }
}

export class AutoRefreshScheduler<E> {
  private current: SchedulerState<E> = initialSchedulerState<E>()
  private timer: unknown = null
  private runner: () => Promise<RefreshOutcome<E>>
  private readonly onChange: ((state: SchedulerState<E>) => void) | undefined
  private readonly clock: SchedulerClock
  /** Bumped on start/stop: a run that ends after them is ignored. */
  private generation = 0

  constructor(options: SchedulerOptions<E>) {
    this.runner = options.run
    this.onChange = options.onChange
    this.clock = options.clock ?? DEFAULT_CLOCK
  }

  get state(): SchedulerState<E> {
    return this.current
  }

  private get paused(): boolean {
    return this.current.userPaused || this.current.pauseReasons.length > 0
  }

  setRunner(run: () => Promise<RefreshOutcome<E>>): void {
    this.runner = run
  }

  /** Starts (or restarts) with a new interval: errors are forgotten, the countdown is full. */
  start(intervalMs: number): void {
    if (!isValidInterval(intervalMs)) return
    this.generation += 1
    this.clearTimer()
    this.patch({
      intervalMs,
      delayMs: intervalMs,
      errors: 0,
      lastError: null,
      userPaused: false,
      status: 'waiting',
      nextAt: null,
      remainingMs: intervalMs
    })
    this.schedule(intervalMs)
  }

  /** Off: nothing runs until `start`. */
  stop(): void {
    this.generation += 1
    this.clearTimer()
    this.patch({
      status: 'off',
      intervalMs: null,
      nextAt: null,
      remainingMs: null,
      errors: 0,
      lastError: null,
      userPaused: false
    })
  }

  setUserPaused(userPaused: boolean): void {
    if (this.current.userPaused === userPaused) return
    this.updatePause({ userPaused })
  }

  setPauseReasons(reasons: readonly string[]): void {
    const same =
      reasons.length === this.current.pauseReasons.length &&
      reasons.every((reason) => this.current.pauseReasons.includes(reason))
    if (same) return
    this.updatePause({ pauseReasons: [...reasons] })
  }

  dispose(): void {
    this.generation += 1
    this.clearTimer()
  }

  private updatePause(patch: Partial<SchedulerState<E>>): void {
    const wasPaused = this.paused
    this.current = { ...this.current, ...patch }
    const paused = this.paused
    const { status } = this.current
    if (status === 'waiting' && paused) {
      // Freeze the countdown.
      const remainingMs = Math.max(0, (this.current.nextAt ?? this.clock.now()) - this.clock.now())
      this.clearTimer()
      this.patch({ status: 'paused', nextAt: null, remainingMs })
      return
    }
    if (status === 'paused' && !paused && wasPaused) {
      this.schedule(this.current.remainingMs ?? this.current.delayMs)
      return
    }
    this.emit()
  }

  private schedule(ms: number): void {
    this.clearTimer()
    if (this.paused) {
      this.patch({ status: 'paused', nextAt: null, remainingMs: ms })
      return
    }
    const generation = this.generation
    this.timer = this.clock.setTimeout(() => {
      this.timer = null
      if (generation === this.generation) void this.fire()
    }, ms)
    this.patch({ status: 'waiting', nextAt: this.clock.now() + ms, remainingMs: ms })
  }

  private async fire(): Promise<void> {
    if (this.paused) {
      this.patch({ status: 'paused', nextAt: null, remainingMs: 0 })
      return
    }
    const generation = this.generation
    this.patch({ status: 'running', nextAt: null, remainingMs: null, runs: this.current.runs + 1 })
    let outcome: RefreshOutcome<E>
    try {
      outcome = await this.runner()
    } catch {
      outcome = { status: 'skipped' }
    }
    if (generation !== this.generation || this.current.intervalMs === null) return
    const intervalMs = this.current.intervalMs
    if (outcome.status === 'done') {
      this.patch({
        errors: 0,
        lastError: null,
        lastSuccessAt: this.clock.now(),
        delayMs: intervalMs
      })
    } else if (outcome.status === 'error') {
      const errors = this.current.errors + 1
      if (errors >= MAX_CONSECUTIVE_ERRORS) {
        this.patch({ status: 'stopped', errors, lastError: outcome.error, nextAt: null })
        return
      }
      this.patch({ errors, lastError: outcome.error, delayMs: backoffDelay(intervalMs, errors) })
    }
    this.schedule(this.current.delayMs)
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer)
      this.timer = null
    }
  }

  private patch(patch: Partial<SchedulerState<E>>): void {
    this.current = { ...this.current, ...patch }
    this.emit()
  }

  private emit(): void {
    this.onChange?.(this.current)
  }
}
