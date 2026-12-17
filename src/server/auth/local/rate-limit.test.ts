import { describe, expect, it } from 'vitest'
import {
  AttemptWindow,
  BASE_LOCK_MS,
  MAX_LOCK_MS,
  NO_LOCKOUT,
  afterFailure,
  isLocked,
  lockDurationMs,
  type LockoutState
} from './rate-limit'

describe('lockout', () => {
  it('locks at the fifth failure for 15 minutes, doubling up to 24 hours', () => {
    let state: LockoutState = NO_LOCKOUT
    for (let i = 0; i < 4; i++) state = afterFailure(state, 0)
    expect(isLocked(state, 0)).toBe(false)
    state = afterFailure(state, 0)
    expect(state.lockedUntil).toBe(BASE_LOCK_MS)
    expect(isLocked(state, BASE_LOCK_MS - 1)).toBe(true)
    expect(isLocked(state, BASE_LOCK_MS)).toBe(false)
    for (let i = 0; i < 5; i++) state = afterFailure(state, BASE_LOCK_MS)
    expect(state.lockedUntil).toBe(BASE_LOCK_MS + 2 * BASE_LOCK_MS)
    expect(lockDurationMs(2)).toBe(4 * BASE_LOCK_MS)
    expect(lockDurationMs(10)).toBe(MAX_LOCK_MS)
    expect(lockDurationMs(1000)).toBe(MAX_LOCK_MS)
  })
})

describe('AttemptWindow', () => {
  it('allows 30 attempts in 10 minutes per key', () => {
    const window = new AttemptWindow()
    for (let i = 0; i < 30; i++) expect(window.take('a', i)).toBe(true)
    expect(window.take('a', 31)).toBe(false)
    expect(window.take('b', 31)).toBe(true)
    expect(window.take('a', 10 * 60 * 1000 + 1)).toBe(true)
  })

  it('gives back the attempts that succeeded', () => {
    const window = new AttemptWindow(2, 1000)
    expect(window.take('a', 1)).toBe(true)
    expect(window.take('a', 2)).toBe(true)
    expect(window.take('a', 3)).toBe(false)
    window.release('a', 2)
    expect(window.take('a', 4)).toBe(true)
    expect(window.take('a', 5)).toBe(false)
  })
})
