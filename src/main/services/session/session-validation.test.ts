import { describe, expect, it } from 'vitest'
import {
  isJsonValue,
  jsonByteSize,
  MAX_JSON_DEPTH,
  MAX_RECENT_CONNECTIONS,
  MAX_RECENT_TABS_BYTES,
  MAX_RECENT_TABS_PER_CONNECTION,
  MAX_SAVED_WINDOWS,
  MAX_SESSION_BYTES,
  MAX_TABS_PER_WINDOW,
  sanitizeRecentConnectionTabs,
  sanitizeRecentTabs,
  sanitizeSessionFile,
  sanitizeTabSnapshots,
  sanitizeWindowBounds,
  sanitizeWindowSession,
  tabIdOf
} from './session-validation'

const tab = (id: string): { tab: { id: string }; state: { filter: string } } => ({
  tab: { id },
  state: { filter: '{}' }
})
const bounds = { x: 10, y: 20, width: 1280, height: 800, maximized: false }
const session = { tabs: [tab('a')], activeTabId: 'a', connectionIds: ['c1'] }

function nested(depth: number): unknown {
  let value: unknown = 1
  for (let i = 0; i < depth; i++) value = { a: value }
  return value
}

describe('session validation', () => {
  it('accepts plain JSON only, with bounded depth', () => {
    expect(isJsonValue({ a: [1, 'x', null, true, { b: 2 }] })).toBe(true)
    expect(isJsonValue(nested(MAX_JSON_DEPTH))).toBe(true)
    expect(isJsonValue(nested(MAX_JSON_DEPTH + 2))).toBe(false)
    for (const bad of [undefined, NaN, Infinity, new Date(), new Map(), () => 1, { a: 1n }]) {
      expect(isJsonValue(bad)).toBe(false)
    }
  })

  it('validates tab snapshots and their caps', () => {
    expect(sanitizeTabSnapshots([{ ...tab('a'), extra: 1 }])).toEqual([tab('a')])
    expect(sanitizeTabSnapshots([{ tab: { id: 'a' } }])).toBeNull()
    expect(sanitizeTabSnapshots('x')).toBeNull()
    expect(sanitizeTabSnapshots([1])).toBeNull()
    const many = Array.from({ length: MAX_TABS_PER_WINDOW + 1 }, (_, i) => tab(String(i)))
    expect(sanitizeTabSnapshots(many)).toBeNull()
    expect(sanitizeTabSnapshots(many.slice(1))).toHaveLength(MAX_TABS_PER_WINDOW)
    const huge = [{ tab: { id: 'a' }, state: 'x'.repeat(MAX_SESSION_BYTES) }]
    expect(sanitizeTabSnapshots(huge)).toBeNull()
  })

  it('reads the tab id when the opaque tab has one', () => {
    expect(tabIdOf(tab('a'))).toBe('a')
    expect(tabIdOf({ tab: 'a', state: null })).toBeNull()
    expect(tabIdOf(undefined)).toBeNull()
  })

  it('validates window sessions', () => {
    expect(sanitizeWindowSession(session)).toEqual(session)
    expect(sanitizeWindowSession({ tabs: [] })).toEqual({
      tabs: [],
      activeTabId: null,
      connectionIds: []
    })
    expect(sanitizeWindowSession({ ...session, connectionIds: ['c', 'c'] })?.connectionIds).toEqual(
      ['c']
    )
    for (const bad of [
      null,
      [],
      { ...session, tabs: undefined },
      { ...session, activeTabId: 5 },
      { ...session, connectionIds: [''] },
      { ...session, connectionIds: 'c' }
    ]) {
      expect(sanitizeWindowSession(bad)).toBeNull()
    }
  })

  it('validates shared recent tabs, dropping bad entries and evicting the oldest', () => {
    const entry = { tabs: [tab('x')], activeTabId: 'x', closedAt: '2026-12-14T10:00:00.000Z' }
    expect(sanitizeRecentConnectionTabs(entry)).toEqual(entry)
    for (const bad of [
      'x',
      { tabs: [], activeTabId: null },
      { ...entry, closedAt: 5 },
      { ...entry, activeTabId: 3 },
      {
        ...entry,
        tabs: Array.from({ length: MAX_RECENT_TABS_PER_CONNECTION + 1 }, (_, i) => tab(`${i}`))
      }
    ]) {
      expect(sanitizeRecentConnectionTabs(bad)).toBeNull()
    }
    expect(sanitizeRecentTabs('x')).toEqual({})
    expect(sanitizeRecentTabs({ c1: entry, c2: 'bad', '': entry })).toEqual({ c1: entry })
    const proto = sanitizeRecentTabs(JSON.parse(`{"__proto__": ${JSON.stringify(entry)}}`))
    expect(Object.keys(proto)).toEqual(['__proto__'])

    const many = Object.fromEntries(
      Array.from({ length: MAX_RECENT_CONNECTIONS + 3 }, (_, i) => [
        `c${i}`,
        {
          ...entry,
          closedAt: `2026-12-14T10:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`
        }
      ])
    )
    const capped = sanitizeRecentTabs(many)
    expect(Object.keys(capped)).toHaveLength(MAX_RECENT_CONNECTIONS)
    expect(capped['c0']).toBeUndefined()
    expect(capped['c102']).toBeDefined()

    const big = (i: number): unknown => ({
      tabs: [{ tab: { id: 'a' }, state: 'x'.repeat(900_000) }],
      activeTabId: null,
      closedAt: `2026-12-1${i}T00:00:00.000Z`
    })
    const bySize = sanitizeRecentTabs(
      Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`c${i}`, big(i)]))
    )
    expect(jsonByteSize(bySize)).toBeLessThanOrEqual(MAX_RECENT_TABS_BYTES)
    expect(Object.keys(bySize)).toEqual(['c2', 'c3', 'c4', 'c5', 'c6'])
  })

  it('validates bounds', () => {
    expect(sanitizeWindowBounds({ ...bounds, x: 10.4 })).toEqual(bounds)
    expect(sanitizeWindowBounds({ x: 1, y: 2, width: 3, height: 4 })).toMatchObject({
      maximized: false
    })
    for (const bad of [
      { ...bounds, width: 0 },
      { ...bounds, x: NaN },
      { ...bounds, y: 1e9 },
      { ...bounds, maximized: 'yes' },
      'x'
    ]) {
      expect(sanitizeWindowBounds(bad)).toBeNull()
    }
  })

  it('starts fresh on a bad file and drops single invalid windows', () => {
    for (const bad of [null, 'x', [], { version: 2, windows: [] }, { version: 1, windows: {} }]) {
      expect(sanitizeSessionFile(bad)).toEqual({ version: 1, windows: [], recentTabs: {} })
    }
    expect(
      sanitizeSessionFile({
        version: 1,
        windows: [{ bounds, session }, { bounds: 'x', session }, 7, { bounds, session: {} }],
        recentTabs: { c1: { tabs: [], activeTabId: null, closedAt: 'x' }, c2: 1 }
      })
    ).toEqual({
      version: 1,
      windows: [{ bounds, session }],
      recentTabs: { c1: { tabs: [], activeTabId: null, closedAt: 'x' } }
    })
    const many = Array.from({ length: MAX_SAVED_WINDOWS + 5 }, () => ({ bounds, session }))
    expect(sanitizeSessionFile({ version: 1, windows: many }).windows).toHaveLength(
      MAX_SAVED_WINDOWS
    )
  })
})
