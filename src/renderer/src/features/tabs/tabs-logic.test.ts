import { describe, expect, it } from 'vitest'
import {
  addTab,
  closeTabById,
  cycleTabId,
  disconnectedConnections,
  moveTabIndex,
  removeTabs,
  setTabReadOnly,
  type TabsSnapshot
} from './tabs-logic'
import type { QueryTab } from './types'

const tab = (id: string, connectionId = 'c1'): QueryTab => ({
  id,
  kind: 'query',
  connectionId,
  database: 'db',
  collection: id,
  readOnly: false
})

const snap = (ids: string[], active: string | null): TabsSnapshot => ({
  tabs: ids.map((id) => tab(id)),
  activeTabId: active
})

const ids = (s: TabsSnapshot): string[] => s.tabs.map((t) => t.id)

describe('tabs logic', () => {
  it('adds a tab after the active one and activates it', () => {
    const s = addTab(snap(['a', 'b', 'c'], 'a'), tab('x'))
    expect(ids(s)).toEqual(['a', 'x', 'b', 'c'])
    expect(s.activeTabId).toBe('x')
    expect(ids(addTab(snap([], null), tab('x')))).toEqual(['x'])
  })

  it('allows several tabs on the same collection', () => {
    const s = addTab(addTab(snap([], null), tab('x')), { ...tab('y'), collection: 'x' })
    expect(s.tabs).toHaveLength(2)
  })

  it('activates the right neighbour, else the left one, when closing the active tab', () => {
    expect(closeTabById(snap(['a', 'b', 'c'], 'b'), 'b')).toEqual(snap(['a', 'c'], 'c'))
    expect(closeTabById(snap(['a', 'b', 'c'], 'c'), 'c')).toEqual(snap(['a', 'b'], 'b'))
    expect(closeTabById(snap(['a'], 'a'), 'a')).toEqual(snap([], null))
  })

  it('keeps the active tab when closing another one', () => {
    expect(closeTabById(snap(['a', 'b', 'c'], 'c'), 'a')).toEqual(snap(['b', 'c'], 'c'))
  })

  it('closes every tab of a connection', () => {
    const s: TabsSnapshot = {
      tabs: [tab('a', 'c1'), tab('b', 'c2'), tab('c', 'c1'), tab('d', 'c2')],
      activeTabId: 'b'
    }
    const next = removeTabs(s, (t) => t.connectionId === 'c2')
    expect(ids(next)).toEqual(['a', 'c'])
    expect(next.activeTabId).toBe('c')
  })

  it('moves tabs, clamping indexes', () => {
    const tabs = snap(['a', 'b', 'c', 'd'], null).tabs
    expect(moveTabIndex(tabs, 0, 2).map((t) => t.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveTabIndex(tabs, 3, 0).map((t) => t.id)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveTabIndex(tabs, 1, 99).map((t) => t.id)).toEqual(['a', 'c', 'd', 'b'])
    expect(moveTabIndex(tabs, 2, 2)).toBe(tabs)
  })

  it('cycles with wrap-around', () => {
    expect(cycleTabId(snap(['a', 'b', 'c'], 'c'), 1)).toBe('a')
    expect(cycleTabId(snap(['a', 'b', 'c'], 'a'), -1)).toBe('c')
    expect(cycleTabId(snap([], null), 1)).toBeNull()
  })

  it('toggles read-only on one tab only', () => {
    const tabs = snap(['a', 'b'], 'a').tabs
    const next = setTabReadOnly(tabs, 'b', true)
    expect(next.map((t) => t.readOnly)).toEqual([false, true])
    expect(next[0]).toBe(tabs[0])
  })

  it('detects connections that went from live to disconnected or disappeared', () => {
    const previous = {
      a: { state: 'connected' },
      b: { state: 'connected' },
      c: { state: 'error' },
      d: { state: 'disconnected' },
      e: { state: 'connecting' }
    }
    const next = {
      a: { state: 'connected' },
      b: { state: 'disconnected' },
      c: { state: 'error' },
      d: { state: 'disconnected' }
    }
    expect(disconnectedConnections(previous, next)).toEqual(['b', 'e'])
  })
})
