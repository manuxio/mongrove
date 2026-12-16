import { describe, expect, it } from 'vitest'
import {
  dropIndex,
  isOutsideWindow,
  parseDraggedTab,
  parseSnapshot,
  parseSnapshots,
  resolveIdCollisions,
  tabToJson,
  type ValidSnapshot
} from './snapshot'
import { insertTabs } from './tabs-logic'
import type { QueryTab, Tab } from './types'

const tab = (id: string, connectionId = 'c1'): QueryTab => ({
  id,
  kind: 'query',
  connectionId,
  database: 'db',
  collection: `coll-${id}`,
  readOnly: false
})

const valid = (id: string): ValidSnapshot => ({ tab: tab(id), state: null })

describe('tab snapshots', () => {
  it('round-trips a tab through JSON', () => {
    const t = { ...tab('a'), readOnly: true }
    expect(
      parseSnapshot({ tab: JSON.parse(JSON.stringify(tabToJson(t))) as unknown, state: { x: 1 } })
    ).toEqual({ tab: t, state: { x: 1 } })
  })

  it('round-trips a Users and roles tab, scoped or on all databases', () => {
    for (const database of ['', 'shop']) {
      const t: Tab = { id: 'u', kind: 'users', connectionId: 'c1', database, readOnly: true }
      expect(tabToJson(t)).not.toHaveProperty('collection')
      expect(parseSnapshot({ tab: tabToJson(t), state: null })).toEqual({ tab: t, state: null })
    }
    expect(
      parseSnapshot({ tab: { id: 'u', kind: 'users', connectionId: 'c1' }, state: null })
    ).toBe(null)
  })

  it('round-trips an indexes tab', () => {
    const t: Tab = { ...tab('a'), kind: 'indexes' }
    expect(parseSnapshot({ tab: tabToJson(t), state: null })).toEqual({ tab: t, state: null })
  })

  it('round-trips an aggregation tab', () => {
    const t: Tab = { ...tab('a'), kind: 'aggregation' }
    expect(parseSnapshot({ tab: tabToJson(t), state: null })).toEqual({ tab: t, state: null })
  })

  it('round-trips a SmartShell tab without a collection', () => {
    const t: Tab = { id: 's', kind: 'shell', connectionId: 'c1', database: 'db', readOnly: true }
    const json = tabToJson(t)
    expect(json).not.toHaveProperty('collection')
    expect(
      parseSnapshot({ tab: JSON.parse(JSON.stringify(json)) as unknown, state: null })
    ).toEqual({ tab: t, state: null })
  })

  it('round-trips a GridFS tab with its bucket', () => {
    const t: Tab = {
      id: 'g',
      kind: 'gridfs',
      connectionId: 'c1',
      database: 'db',
      bucket: 'recordings',
      readOnly: true
    }
    const json = tabToJson(t)
    expect(json).not.toHaveProperty('collection')
    expect(
      parseSnapshot({ tab: JSON.parse(JSON.stringify(json)) as unknown, state: null })
    ).toEqual({ tab: t, state: null })
    // A GridFS tab needs its bucket.
    expect(parseSnapshot({ tab: { ...t, bucket: '' }, state: null })).toBeNull()
    expect(parseSnapshot({ tab: { ...tab('x'), kind: 'gridfs' }, state: null })).toBeNull()
  })

  it('ignores a collection on a SmartShell tab and still needs its database', () => {
    const parsed = parseSnapshot({ tab: { ...tab('s'), kind: 'shell' }, state: null })
    expect(parsed?.tab).toEqual({
      id: 's',
      kind: 'shell',
      connectionId: 'c1',
      database: 'db',
      readOnly: false
    })
    expect(
      parseSnapshot({ tab: { id: 's', kind: 'shell', connectionId: 'c1' }, state: null })
    ).toBeNull()
  })

  it('drops invalid or unknown tabs', () => {
    const good = { tab: tabToJson(tab('a')), state: null }
    const list = [
      good,
      null,
      'tab',
      { tab: { ...tab('b'), kind: 'gridfs' }, state: null },
      { tab: { ...tab('c'), id: '' }, state: null },
      { tab: { ...tab('d'), database: 42 }, state: null },
      { tab: { ...tab('e'), collection: 'x'.repeat(5000) }, state: null },
      { state: {} }
    ]
    expect(parseSnapshots(list).map((s) => s.tab.id)).toEqual(['a'])
    expect(parseSnapshots({ not: 'an array' })).toEqual([])
  })

  it('treats a non-boolean readOnly as false and a missing state as null', () => {
    const parsed = parseSnapshot({ tab: { ...tab('a'), readOnly: 'yes' } })
    expect(parsed?.tab.readOnly).toBe(false)
    expect(parsed?.state).toBeNull()
  })

  it('keeps ids and renames only colliding ones', () => {
    let n = 0
    const newId = (): string => `new-${++n}`
    const { snapshots, renamed } = resolveIdCollisions(
      [valid('a'), valid('b'), valid('b')],
      ['a', 'new-1'],
      newId
    )
    expect(snapshots.map((s) => s.tab.id)).toEqual(['new-2', 'b', 'new-3'])
    expect(renamed.get('a')).toBe('new-2')
    expect(renamed.has('b')).toBe(true)
  })

  it('parses a drag payload from another window', () => {
    const payload = JSON.stringify({
      sourceWindowId: 3,
      snapshot: { tab: tabToJson(tab('a')), state: { fields: {} } }
    })
    expect(parseDraggedTab(payload)).toEqual({
      sourceWindowId: 3,
      snapshot: { tab: tab('a'), state: { fields: {} } }
    })
    expect(parseDraggedTab('not json')).toBeNull()
    expect(parseDraggedTab('')).toBeNull()
    expect(parseDraggedTab(JSON.stringify({ sourceWindowId: '3', snapshot: {} }))).toBeNull()
  })
})

describe('drop position', () => {
  const rects = [
    { left: 0, width: 100 },
    { left: 100, width: 100 },
    { left: 200, width: 100 }
  ]

  it('counts the tabs whose centre is left of the pointer', () => {
    expect(dropIndex(rects, -10)).toBe(0)
    expect(dropIndex(rects, 40)).toBe(0)
    expect(dropIndex(rects, 60)).toBe(1)
    expect(dropIndex(rects, 260)).toBe(3)
    expect(dropIndex([], 100)).toBe(0)
  })

  it('skips the dragged tab when reordering', () => {
    // Dragging the first tab past the centre of the second: it goes to index 1.
    expect(dropIndex(rects, 160, 0)).toBe(1)
    expect(dropIndex(rects, 400, 0)).toBe(2)
    expect(dropIndex(rects, 10, 2)).toBe(0)
  })

  it('detects a pointer outside the window', () => {
    const bounds = { screenX: 100, screenY: 100, outerWidth: 800, outerHeight: 600 }
    expect(isOutsideWindow({ screenX: 500, screenY: 300 }, bounds)).toBe(false)
    expect(isOutsideWindow({ screenX: 50, screenY: 300 }, bounds)).toBe(true)
    expect(isOutsideWindow({ screenX: 500, screenY: 700 }, bounds)).toBe(true)
    expect(isOutsideWindow({ screenX: 900, screenY: 300 }, bounds)).toBe(true)
  })
})

describe('insertTabs', () => {
  const state = { tabs: [tab('a'), tab('b')], activeTabId: 'a' }

  it('inserts at the index and activates the requested tab', () => {
    const s = insertTabs(state, [tab('x'), tab('y')], 1, 'y')
    expect(s.tabs.map((t) => t.id)).toEqual(['a', 'x', 'y', 'b'])
    expect(s.activeTabId).toBe('y')
  })

  it('appends by default, activates the first added tab, skips duplicates', () => {
    const s = insertTabs(state, [tab('a'), tab('x')])
    expect(s.tabs.map((t) => t.id)).toEqual(['a', 'b', 'x'])
    expect(s.activeTabId).toBe('x')
    expect(insertTabs(state, [tab('a')])).toBe(state)
  })

  it('clamps the index', () => {
    expect(insertTabs(state, [tab('x')], 99).tabs.map((t) => t.id)).toEqual(['a', 'b', 'x'])
    expect(insertTabs(state, [tab('x')], -5).tabs.map((t) => t.id)).toEqual(['x', 'a', 'b'])
  })
})

describe('server status and profiler tabs', () => {
  it('round-trip without a collection', () => {
    const tabs: Tab[] = [
      { id: 's', kind: 'serverStatus', connectionId: 'c', database: 'admin', readOnly: true },
      { id: 'p', kind: 'profiler', connectionId: 'c', database: 'shop', readOnly: false }
    ]
    for (const t of tabs) {
      const json = tabToJson(t)
      expect(json).not.toHaveProperty('collection')
      expect(parseSnapshot({ tab: json, state: null })).toEqual({ tab: t, state: null })
    }
  })
})
