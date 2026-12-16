import { beforeEach, describe, expect, it } from 'vitest'
import type { SavedConnection } from '@shared/types/connection'
import type { AccessContext } from '../access/permissions'
import { useConnectionsStore } from '../connections/store'
import { useTabsStore } from '../tabs/store'
import { tabCollection, type Tab } from '../tabs/types'
import { adminAccess } from './access'
import { closeTabsWhere, retargetTabs, sameCollection } from './after-change'
import { useDatabaseAdminStore } from './store'

function saved(readOnlyByDefault: boolean, access?: 'read' | 'readwrite'): SavedConnection {
  return {
    config: { id: 'c', name: 'c', hosts: [], appearance: { readOnlyByDefault } },
    secrets: {},
    ...(access ? { access } : {})
  } as unknown as SavedConnection
}

const desktop: AccessContext = { mode: 'desktop', user: null }
const serverUser: AccessContext = {
  mode: 'server',
  user: { sub: 'bob', name: 'Bob', isAdmin: false }
}

describe('adminAccess', () => {
  it('allows changes on writable connections', () => {
    expect(adminAccess(desktop, saved(false), false)).toBe('unlocked')
    expect(adminAccess(serverUser, saved(false, 'readwrite'), false)).toBe('unlocked')
  })

  it('locks connections that open read-only until unlocked', () => {
    expect(adminAccess(desktop, saved(true), false)).toBe('locked')
    expect(adminAccess(desktop, saved(true), true)).toBe('unlocked')
  })

  it('never allows changes with read-only access', () => {
    expect(adminAccess(serverUser, saved(false, 'read'), true)).toBe('noAccess')
    expect(adminAccess(serverUser, saved(false), false)).toBe('noAccess')
  })
})

describe('tabs after a change', () => {
  const tab = (id: string, database: string, collection: string): Tab => ({
    id,
    kind: 'query',
    connectionId: 'c',
    database,
    collection,
    readOnly: false
  })

  beforeEach(() => {
    useTabsStore.setState({
      tabs: [tab('t1', 'db', 'a'), tab('t2', 'db', 'b'), tab('t3', 'other', 'a')],
      activeTabId: 't1'
    })
  })

  it('follows a renamed collection', () => {
    retargetTabs({ connectionId: 'c', database: 'db', collection: 'a' }, 'renamed')
    expect(
      useTabsStore.getState().tabs.map((t) => `${t.database}.${tabCollection(t) ?? ''}`)
    ).toEqual(['db.renamed', 'db.b', 'other.a'])
  })

  it('closes the tabs of a dropped collection or database', () => {
    const ref = { connectionId: 'c', database: 'db', collection: 'a' }
    closeTabsWhere((t) => sameCollection(t, ref))
    expect(useTabsStore.getState().tabs.map((t) => t.id)).toEqual(['t2', 't3'])
    closeTabsWhere((t) => t.database === 'db')
    expect(useTabsStore.getState().tabs.map((t) => t.id)).toEqual(['t3'])
  })
})

describe('unlock', () => {
  it('is forgotten when the connection closes', () => {
    useConnectionsStore.setState({ statuses: { c: { connectionId: 'c', state: 'connected' } } })
    useDatabaseAdminStore.getState().setUnlocked('c', true)
    expect(useDatabaseAdminStore.getState().unlocked).toEqual({ c: true })
    useConnectionsStore.setState({ statuses: { c: { connectionId: 'c', state: 'disconnected' } } })
    expect(useDatabaseAdminStore.getState().unlocked).toEqual({})
  })
})
