import { describe, expect, it } from 'vitest'
import type { McpConfirmRequest } from '@shared/types/mcp'
import {
  confirmAccentColor,
  countdownFraction,
  enqueueRequest,
  formatCountdown,
  remainingMs,
  removeRequest
} from './confirm-logic'

function request(id: string, overrides: Partial<McpConfirmRequest> = {}): McpConfirmRequest {
  return {
    id,
    client: 'Claude Code',
    tool: 'insert_documents',
    connectionId: 'c1',
    connectionName: 'Staging',
    environment: 'test',
    color: null,
    database: 'shop',
    collection: 'orders',
    operation: 'db.orders.insertOne({ a: 1 })',
    affected: 1,
    warning: null,
    samples: [],
    reason: null,
    canTrust: true,
    expiresAt: '2026-12-15T10:01:00.000Z',
    ...overrides
  }
}

describe('confirmation queue', () => {
  it('appends in order and ignores a repeated id', () => {
    let queue = enqueueRequest([], request('a'))
    queue = enqueueRequest(queue, request('b'))
    queue = enqueueRequest(queue, request('a', { tool: 'other' }))
    expect(queue.map((r) => r.id)).toEqual(['a', 'b'])
    expect(queue[0]?.tool).toBe('insert_documents')
  })

  it('removes by id', () => {
    const queue = [request('a'), request('b')]
    expect(removeRequest(queue, 'a').map((r) => r.id)).toEqual(['b'])
    expect(removeRequest(queue, 'x')).toHaveLength(2)
  })
})

describe('countdown', () => {
  const now = Date.parse('2026-12-15T10:00:00.000Z')

  it('computes the time left, never negative', () => {
    expect(remainingMs('2026-12-15T10:01:00.000Z', now)).toBe(60_000)
    expect(remainingMs('2026-12-15T09:59:00.000Z', now)).toBe(0)
    expect(remainingMs('not a date', now)).toBe(0)
  })

  it('formats m:ss rounding up', () => {
    expect(formatCountdown(60_000)).toBe('1:00')
    expect(formatCountdown(47_000)).toBe('0:47')
    expect(formatCountdown(46_001)).toBe('0:47')
    expect(formatCountdown(500)).toBe('0:01')
    expect(formatCountdown(0)).toBe('0:00')
    expect(formatCountdown(-5)).toBe('0:00')
  })

  it('gives the bar fraction', () => {
    expect(countdownFraction(30_000)).toBe(0.5)
    expect(countdownFraction(90_000)).toBe(1)
    expect(countdownFraction(-1)).toBe(0)
  })

  it('uses the connection colour, else the environment colour', () => {
    expect(confirmAccentColor({ color: '#2e64c4', environment: 'production' })).toBe('#2e64c4')
    expect(confirmAccentColor({ color: null, environment: 'production' })).toBe('#c0392b')
  })
})
