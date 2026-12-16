/**
 * What happens in the rest of the interface after a database or collection changed
 * (features/database-management.md): the tree reloads the affected part, and query tabs
 * follow a renamed collection or close with a dropped one.
 */
import type { CollectionRef } from '@shared/types/explorer'
import { useExplorerStore } from '../explorer/store'
import { loadKeys, type ConnectionNode, type DatabaseNode } from '../explorer/tree-model'
import { useTabsStore } from '../tabs/store'
import type { CollectionTab, Tab } from '../tabs/types'

const NODE_BASE = { name: '', children: null, loadKey: null, loaded: false } as const

/** Reloads the database list of a connection (and every loaded database below it). */
export function refreshConnection(connectionId: string): void {
  const node: ConnectionNode = {
    ...NODE_BASE,
    kind: 'connection',
    id: JSON.stringify(['conn', connectionId]),
    connectionId,
    connected: true
  }
  useExplorerStore.getState().refresh(node)
}

/** Reloads the collections of one database. */
export function refreshDatabase(connectionId: string, database: string): void {
  const node: DatabaseNode = {
    ...NODE_BASE,
    kind: 'database',
    id: JSON.stringify(['db', connectionId, database]),
    connectionId,
    database
  }
  useExplorerStore.getState().refresh(node)
}

/**
 * Whether the database list may have changed after the collection change: a database with
 * no other collection (as last loaded) disappears from MongoDB when it is dropped.
 */
export function wasLastCollection(connectionId: string, database: string): boolean {
  const contents = useExplorerStore.getState().contents[loadKeys.contents(connectionId, database)]
  if (!contents) return true
  const count =
    contents.collections.length + contents.system.length + contents.gridFsBuckets.length * 2
  return count <= 1
}

function isCollectionTab(tab: Tab): tab is CollectionTab {
  return tab.kind !== 'shell' && tab.kind !== 'serverStatus' && tab.kind !== 'profiler'
}

/**
 * Closes the collection tabs that match (their collection no longer exists). SmartShell
 * tabs stay: a shell works on any database, even a dropped one.
 */
export function closeTabsWhere(match: (tab: CollectionRef) => boolean): void {
  const store = useTabsStore.getState()
  for (const tab of store.tabs.filter(isCollectionTab).filter(match)) store.closeTab(tab.id)
}

/** Query tabs of a renamed collection follow it to its new name. */
export function retargetTabs(from: CollectionRef, newName: string): void {
  useTabsStore.setState((state) => {
    const moves = (tab: Tab): tab is CollectionTab =>
      isCollectionTab(tab) && sameCollection(tab, from)
    if (!state.tabs.some(moves)) return state
    return {
      tabs: state.tabs.map((tab) => (moves(tab) ? { ...tab, collection: newName } : tab))
    }
  })
}

export function sameCollection(a: CollectionRef, b: CollectionRef): boolean {
  return (
    a.connectionId === b.connectionId && a.database === b.database && a.collection === b.collection
  )
}
