import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AutoRefreshScheduler,
  backoffDelay,
  isValidInterval,
  MAX_BACKOFF_MS,
  type RefreshOutcome
} from './scheduler'

type Outcome = RefreshOutcome<string>

/** A runner whose runs end when the test resolves them. */
function controlledRunner(): {
  run: () => Promise<Outcome>
  calls: () => number
  finish: (outcome: Outcome) => Promise<void>
} {
  const pending: ((outcome: Outcome) => void)[] = []
  let calls = 0
  return {
    run: () =>
      new Promise<Outcome>((resolve) => {
        calls += 1
        pending.push(resolve)
      }),
    calls: () => calls,
    finish: async (outcome) => {
      pending.shift()?.(outcome)
      // Let the scheduler's `await` continue.
      await Promise.resolve()
      await Promise.resolve()
    }
  }
}

describe('auto-refresh scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('accepts intervals from 5 s to 24 h only', () => {
    expect(isValidInterval(4_999)).toBe(false)
    expect(isValidInterval(5_000)).toBe(true)
    expect(isValidInterval(24 * 3_600_000)).toBe(true)
    expect(isValidInterval(24 * 3_600_000 + 1)).toBe(false)
    expect(isValidInterval('5000')).toBe(false)
    expect(isValidInterval(5_000.5)).toBe(false)
  })

  it('starts off and runs nothing until started', () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    expect(scheduler.state.status).toBe('off')
    vi.advanceTimersByTime(60_000)
    expect(runner.calls()).toBe(0)
  })

  it('runs after the interval, and the next run N s after the previous one finished', async () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(5_000)
    expect(scheduler.state.status).toBe('waiting')
    vi.advanceTimersByTime(4_999)
    expect(runner.calls()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(runner.calls()).toBe(1)
    expect(scheduler.state.status).toBe('running')
    expect(scheduler.state.runs).toBe(1)

    // A slow run: no second run while the first one is still going.
    vi.advanceTimersByTime(20_000)
    expect(runner.calls()).toBe(1)
    await runner.finish({ status: 'done' })
    expect(scheduler.state.status).toBe('waiting')
    expect(scheduler.state.lastSuccessAt).not.toBeNull()
    vi.advanceTimersByTime(4_999)
    expect(runner.calls()).toBe(1)
    vi.advanceTimersByTime(1)
    expect(runner.calls()).toBe(2)
  })

  it('doubles the delay after errors, up to 5 min, and a success restores it', async () => {
    expect(backoffDelay(10_000, 0)).toBe(10_000)
    expect(backoffDelay(10_000, 1)).toBe(20_000)
    expect(backoffDelay(10_000, 2)).toBe(40_000)
    expect(backoffDelay(60_000, 4)).toBe(MAX_BACKOFF_MS)
    // An interval longer than the cap is never shortened.
    expect(backoffDelay(15 * 60_000, 3)).toBe(15 * 60_000)

    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(10_000)
    vi.advanceTimersByTime(10_000)
    await runner.finish({ status: 'error', error: 'boom' })
    expect(scheduler.state.errors).toBe(1)
    expect(scheduler.state.lastError).toBe('boom')
    expect(scheduler.state.delayMs).toBe(20_000)
    vi.advanceTimersByTime(19_999)
    expect(runner.calls()).toBe(1)
    vi.advanceTimersByTime(1)
    expect(runner.calls()).toBe(2)
    await runner.finish({ status: 'done' })
    expect(scheduler.state.errors).toBe(0)
    expect(scheduler.state.lastError).toBeNull()
    expect(scheduler.state.delayMs).toBe(10_000)
  })

  it('stops after 5 errors in a row', async () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(5_000)
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(MAX_BACKOFF_MS)
      await runner.finish({ status: 'error', error: `e${i}` })
    }
    expect(runner.calls()).toBe(5)
    expect(scheduler.state.status).toBe('stopped')
    expect(scheduler.state.lastError).toBe('e4')
    vi.advanceTimersByTime(60 * 60_000)
    expect(runner.calls()).toBe(5)
    // Starting again forgets the errors.
    scheduler.start(5_000)
    expect(scheduler.state.errors).toBe(0)
    expect(scheduler.state.status).toBe('waiting')
  })

  it('freezes the countdown while paused and goes on when every reason ends', () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(10_000)
    vi.advanceTimersByTime(4_000)
    scheduler.setPauseReasons(['hidden'])
    expect(scheduler.state.status).toBe('paused')
    expect(scheduler.state.remainingMs).toBe(6_000)
    scheduler.setUserPaused(true)
    vi.advanceTimersByTime(60_000)
    expect(runner.calls()).toBe(0)
    scheduler.setPauseReasons([])
    // Still paused by the user.
    expect(scheduler.state.status).toBe('paused')
    scheduler.setUserPaused(false)
    expect(scheduler.state.status).toBe('waiting')
    vi.advanceTimersByTime(5_999)
    expect(runner.calls()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(runner.calls()).toBe(1)
  })

  it('a pause during a run lets it finish, then waits', async () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(5_000)
    vi.advanceTimersByTime(5_000)
    scheduler.setPauseReasons(['typing'])
    expect(scheduler.state.status).toBe('running')
    await runner.finish({ status: 'done' })
    expect(scheduler.state.status).toBe('paused')
    expect(scheduler.state.remainingMs).toBe(5_000)
    vi.advanceTimersByTime(30_000)
    expect(runner.calls()).toBe(1)
    scheduler.setPauseReasons([])
    vi.advanceTimersByTime(5_000)
    expect(runner.calls()).toBe(2)
  })

  it('starting while a reason holds waits for it to end', () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.setPauseReasons(['dialog'])
    scheduler.start(5_000)
    expect(scheduler.state.status).toBe('paused')
    vi.advanceTimersByTime(20_000)
    expect(runner.calls()).toBe(0)
    scheduler.setPauseReasons([])
    vi.advanceTimersByTime(5_000)
    expect(runner.calls()).toBe(1)
  })

  it('stop cancels the countdown and ignores a run that ends afterwards', async () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(5_000)
    vi.advanceTimersByTime(5_000)
    scheduler.stop()
    await runner.finish({ status: 'error', error: 'late' })
    expect(scheduler.state.status).toBe('off')
    expect(scheduler.state.lastError).toBeNull()
    vi.advanceTimersByTime(60_000)
    expect(runner.calls()).toBe(1)
  })

  it('a skipped run keeps the delay and counts no error', async () => {
    const runner = controlledRunner()
    const scheduler = new AutoRefreshScheduler({ run: runner.run })
    scheduler.start(5_000)
    vi.advanceTimersByTime(5_000)
    await runner.finish({ status: 'skipped' })
    expect(scheduler.state.errors).toBe(0)
    expect(scheduler.state.status).toBe('waiting')
    expect(scheduler.state.delayMs).toBe(5_000)
  })

  it('reports every change', () => {
    const onChange = vi.fn()
    const scheduler = new AutoRefreshScheduler({ run: controlledRunner().run, onChange })
    scheduler.start(5_000)
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'waiting' }))
    scheduler.stop()
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'off' }))
  })
})
