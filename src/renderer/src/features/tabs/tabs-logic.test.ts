import { describe, expect, it } from 'vitest'
import {
  addTab,
  closeTabById,
  closeTabsById,
  CLOSE_ACTIONS,
  cycleTabId,
  disconnectedConnections,
  moveTabIndex,
  removeTabs,
  setTabReadOnly,
  tabsToClose,
  type TabsSnapshot
} from './tabs-logic'
import type { QueryTab, ShellTab, Tab } from './types'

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

describe('tabsToClose', () => {
  const q = (id: string, connectionId: string, database: string, collection: string): QueryTab => ({
    id,
    kind: 'query',
    connectionId,
    database,
    collection,
    readOnly: false
  })
  const shell = (id: string, connectionId: string, database: string): ShellTab => ({
    id,
    kind: 'shell',
    connectionId,
    database,
    readOnly: false
  })
  // Strip order: c1/db1 (users ×2, orders), c1 shell on db1, c1/db2, c2/db1 users.
  const strip: Tab[] = [
    q('a', 'c1', 'db1', 'users'),
    q('b', 'c1', 'db1', 'orders'),
    { ...q('c', 'c1', 'db1', 'users'), kind: 'aggregation' },
    shell('s', 'c1', 'db1'),
    q('d', 'c1', 'db2', 'users'),
    q('e', 'c2', 'db1', 'users')
  ]

  it('closes the others, to the right and to the left by strip position', () => {
    expect(tabsToClose(strip, 'c', 'others')).toEqual(['a', 'b', 's', 'd', 'e'])
    expect(tabsToClose(strip, 'c', 'right')).toEqual(['s', 'd', 'e'])
    expect(tabsToClose(strip, 'c', 'left')).toEqual(['a', 'b'])
    expect(tabsToClose(strip, 'c', 'all')).toEqual(['a', 'b', 'c', 's', 'd', 'e'])
  })

  it('keeps the same collection, database or connection', () => {
    // Same collection name on another database or connection is another collection.
    expect(tabsToClose(strip, 'a', 'otherCollections')).toEqual(['b', 's', 'd', 'e'])
    expect(tabsToClose(strip, 'a', 'otherDatabases')).toEqual(['d', 'e'])
    expect(tabsToClose(strip, 'a', 'otherConnections')).toEqual(['e'])
    expect(tabsToClose(strip, 'e', 'otherConnections')).toEqual(['a', 'b', 'c', 's', 'd'])
  })

  it('gives a shell tab no collection action, but database and connection ones', () => {
    expect(tabsToClose(strip, 's', 'otherCollections')).toEqual([])
    expect(tabsToClose(strip, 's', 'otherDatabases')).toEqual(['d', 'e'])
    expect(tabsToClose(strip, 's', 'otherConnections')).toEqual(['e'])
    expect(tabsToClose(strip, 's', 'others')).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('treats a GridFS tab as its <bucket>.files collection', () => {
    const withBucket: Tab[] = [
      ...strip,
      {
        id: 'g',
        kind: 'gridfs',
        connectionId: 'c1',
        database: 'db1',
        bucket: 'fs',
        readOnly: false
      },
      q('f', 'c1', 'db1', 'fs.files')
    ]
    expect(tabsToClose(withBucket, 'g', 'otherCollections')).toEqual(['a', 'b', 'c', 's', 'd', 'e'])
  })

  it('closes nothing at the edges', () => {
    expect(tabsToClose(strip, 'a', 'left')).toEqual([])
    expect(tabsToClose(strip, 'e', 'right')).toEqual([])
    expect(tabsToClose(strip, 'a', 'right')).toEqual(['b', 'c', 's', 'd', 'e'])
    expect(tabsToClose(strip, 'e', 'left')).toEqual(['a', 'b', 'c', 's', 'd'])
  })

  it('with a single tab only "close all" closes something', () => {
    const one = [q('a', 'c1', 'db1', 'users')]
    for (const action of CLOSE_ACTIONS) {
      expect(tabsToClose(one, 'a', action)).toEqual(action === 'all' ? ['a'] : [])
    }
  })

  it('closes nothing for an unknown tab', () => {
    for (const action of CLOSE_ACTIONS) expect(tabsToClose(strip, 'x', action)).toEqual([])
    expect(tabsToClose([], 'a', 'all')).toEqual([])
  })

  it('closes nothing when every tab is on the same collection', () => {
    const same = [q('a', 'c1', 'db1', 'users'), q('b', 'c1', 'db1', 'users')]
    expect(tabsToClose(same, 'a', 'otherCollections')).toEqual([])
    expect(tabsToClose(same, 'a', 'otherDatabases')).toEqual([])
    expect(tabsToClose(same, 'a', 'otherConnections')).toEqual([])
    expect(tabsToClose(same, 'a', 'others')).toEqual(['b'])
  })
})

describe('closeTabsById', () => {
  it('keeps the active tab when it stays open', () => {
    const next = closeTabsById(snap(['a', 'b', 'c', 'd'], 'b'), new Set(['c', 'd']), 'a')
    expect(ids(next)).toEqual(['a', 'b'])
    expect(next.activeTabId).toBe('b')
  })

  it('activates the clicked tab when the active one is closed', () => {
    const next = closeTabsById(snap(['a', 'b', 'c', 'd'], 'd'), new Set(['c', 'd']), 'a')
    expect(ids(next)).toEqual(['a', 'b'])
    expect(next.activeTabId).toBe('a')
  })

  it('falls back to the neighbour when the clicked tab is closed too', () => {
    const next = closeTabsById(snap(['a', 'b', 'c'], 'b'), new Set(['a', 'b']), 'a')
    expect(next.activeTabId).toBe('c')
  })

  it('closes everything and leaves no active tab', () => {
    const next = closeTabsById(snap(['a', 'b'], 'a'), new Set(['a', 'b']), 'a')
    expect(next).toEqual({ tabs: [], activeTabId: null })
  })

  it('returns the same state when nothing matches', () => {
    const s = snap(['a'], 'a')
    expect(closeTabsById(s, new Set(['x']), 'a')).toBe(s)
  })
})
