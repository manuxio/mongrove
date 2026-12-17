import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  AttemptWindow,
  BASE_LOCK_MS,
  MAX_LOCK_MS,
  NO_LOCKOUT,
  afterFailure,
  clientAddress,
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
})

describe('clientAddress', () => {
  const request = (headers: Record<string, string>): IncomingMessage =>
    ({ headers, socket: { remoteAddress: '10.0.0.9' } }) as unknown as IncomingMessage
  it('uses the socket, or the last forwarded hop behind a trusted proxy', () => {
    const forwarded = request({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' })
    expect(clientAddress(forwarded, false)).toBe('10.0.0.9')
    expect(clientAddress(forwarded, true)).toBe('5.6.7.8')
    expect(clientAddress(request({}), true)).toBe('10.0.0.9')
  })
})
