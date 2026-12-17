import { updateQueryTab } from '../query/store'
import { OPEN_COLLECTION_SORT } from '../query/state'
import { defaultQueryFor } from '../library/library-store'
import { queryToFields } from '../history/history-model'
import { skipNextRecord } from '../history/record'
import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import type { DatabaseRef } from '@shared/ipc-contract'
import type { TabSnapshot } from '@shared/types/session'
import { canWrite } from '../access/permissions'
import { useConnectionsStore, type ConnectionsState } from '../connections/store'
import { isServerMode, useAppMode } from '@renderer/platform/mode'
import { useDocumentsStore } from '../documents/store'
import { restoreFromSnapshot, toSnapshotState } from '../query/store'
import { disposeAutoRefresh } from '../auto-refresh/store'
import {
  restoreAggregationSnapshot,
  toAggregationSnapshotState,
  updateAggregationTab,
  useAggregationStore
} from '../aggregation/store'
import { createStage, replaceStages, type StageState } from '../aggregation/state'
import { createShellTabState } from '../shell/state'
import { restoreShellSnapshot, toShellSnapshotState, updateShellTab } from '../shell/store'
import { closeShellSession } from '../shell/session'
import { useServerStatusStore } from '../server-status/store'
import {
  initGridFsTab,
  restoreGridFsSnapshot,
  toGridFsSnapshotState,
  useGridFsStore
} from '../gridfs/store'
import type { BucketRef } from '@shared/types/gridfs'
import { removeTabTransfers } from '../gridfs/transfers'
import { disposeInsightsTab, setSchemaFilter } from '../insights/tab-state'
import { resolveIdCollisions, tabToJson, type ValidSnapshot } from './snapshot'
import {
  addTab,
  closeTabById,
  closeTabsById,
  cycleTabId,
  disconnectedConnections,
  insertTabs,
  moveTabIndex,
  removeTabs,
  setTabReadOnly
} from './tabs-logic'
import type {
  AggregationTab,
  CollectionStatsTab,
  DatabaseStatsTab,
  GridFsTab,
  IndexesTab,
  ProfilerTab,
  QueryTab,
  SchemaTab,
  ServerStatusTab,
  ShellTab,
  Tab,
  UsersTab
} from './types'
import { STATELESS_TAB_KINDS } from './types'
import { randomId } from '@renderer/lib/random-id'

export interface TabsState {
  tabs: Tab[]
  activeTabId: string | null
  /**
   * Opens a new query tab on a collection and activates it. Always a new tab: several tabs
   * on the same collection are allowed. `readOnly` starts from the connection's
   * "open read-only" default. Returns the new tab id.
   */
  openQueryTab: (ref: CollectionRef) => string
  /**
   * Opens the index management of a collection (features/indexes.md), or activates the one
   * already open. Locked like a query tab. Returns the tab id.
   */
  openIndexesTab: (ref: CollectionRef) => string
  /**
   * Opens a new aggregation editor on a collection (features/aggregation-editor.md) with
   * `stages` (default: one empty `$match`); `autoRun` runs it once shown. Returns the tab id.
   */
  openAggregationTab: (
    ref: CollectionRef,
    options?: { stages?: StageState[]; autoRun?: boolean }
  ) => string
  /**
   * Opens a new SmartShell tab on a connection and database (features/smartshell.md), with
   * `text` in its editor. Locked like a query tab. Returns the tab id.
   */
  openShellTab: (ref: DatabaseRef, options?: { text?: string }) => string
  /**
   * Opens the server status of a connection (features/server-status.md), or activates the
   * one already open. Kill is locked like a query tab. Returns the tab id.
   */
  openServerStatusTab: (connectionId: string) => string
  /**
   * Opens the profiler of a database (features/profiler.md), or activates the one already
   * open. Changing the level is locked like a query tab. Returns the tab id.
   */
  openProfilerTab: (ref: DatabaseRef) => string
  /**
   * Opens the files of a GridFS bucket (features/gridfs.md), or activates the tab already
   * open on it. Locked like a query tab. Returns the tab id.
   */
  openGridFsTab: (ref: BucketRef) => string
  /**
   * Opens the statistics of a database (features/database-statistics.md), or activates the
   * one already open. Returns the tab id.
   */
  openDatabaseStatsTab: (ref: DatabaseRef) => string
  /** Opens the statistics of a collection, or activates the one already open. */
  openCollectionStatsTab: (ref: CollectionRef) => string
  /**
   * Opens the schema analysis of a collection (features/schema-analysis.md), or activates
   * the one already open. `filter` (a query tab's filter) fills its Filter field. Nothing runs.
   */
  openSchemaTab: (ref: CollectionRef, options?: { filter?: string }) => string
  /** The shell's current database changed (`use`): the tab follows it. */
  setShellDatabase: (id: string, database: string) => void
  /**
   * Opens the Users and roles tab of a connection (features/users-and-roles.md), or
   * activates the one already open, scoped to `database` ('' = all databases; an open tab
   * switches to it). Locked like a query tab. Returns the tab id.
   */
  openUsersTab: (ref: DatabaseRef) => string
  /** The Users and roles tab's database scope changed ('' = all databases). */
  setUsersScope: (id: string, database: string) => void
  closeTab: (id: string) => void
  /**
   * Closes several tabs at once (bulk close actions, features/tab-close-actions.md), each
   * with the same clean-up as `closeTab`. When the active tab goes away, `activate` becomes
   * active if it is still open. No confirmation: callers deal with pending changes first.
   */
  closeTabs: (ids: readonly string[], activate?: string | null) => void
  /** Closes every tab of a connection (used when it is disconnected). */
  closeConnectionTabs: (connectionId: string) => void
  activateTab: (id: string) => void
  /** Activates the tab `step` positions away (wrapping): +1 next, -1 previous. */
  cycleTabs: (step: number) => void
  moveTab: (fromIndex: number, toIndex: number) => void
  setReadOnly: (id: string, readOnly: boolean) => void
  /**
   * Adds tabs from snapshots (session restore, a tab dropped from another window): ids that
   * collide get a new one, the query state is restored (nothing is run). Inserts at `index`
   * (default: the end) and activates `activeTabId` (old id) or the first added tab. Returns
   * the ids the tabs got, in order.
   */
  addSnapshots: (
    snapshots: ValidSnapshot[],
    options?: { index?: number; activeTabId?: string | null }
  ) => string[]
  /**
   * Removes a tab that moved to another window: no confirmation, no user-close side
   * effects (its state now lives in the other window).
   */
  removeMovedTab: (id: string) => void
}

/** The per-tab state a user-closed tab leaves behind. */
function cleanUpClosedTab(id: string): void {
  useAggregationStore.getState().removeTab(id)
  useGridFsStore.getState().removeTab(id)
  removeTabTransfers(id)
  // Closing the tab ends its shell process.
  closeShellSession(id)
  // Pending changes and selection live in memory only.
  useDocumentsStore.getState().removeTab(id)
  // Chart samples and filters of a server status tab.
  useServerStatusStore.getState().removeTab(id)
  disposeAutoRefresh(id)
  // Cached statistics and a running schema analysis (stopped).
  disposeInsightsTab(id)
}

/** A new tab's lock: the connection's "open read-only" default, or read-only access. */
function initialReadOnly(connectionId: string): boolean {
  const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === connectionId)
  return (
    (saved?.config.appearance.readOnlyByDefault ?? false) || !canWrite(useAppMode.getState(), saved)
  )
}

export function newTabId(): string {
  return `tab-${randomId()}`
}

export const useTabsStore = create<TabsState>()((set, get) => ({
  tabs: [],
  activeTabId: null,

  openQueryTab(ref) {
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: QueryTab = {
      id: newTabId(),
      kind: 'query',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      // Read-only access locks the tab whatever the connection's own default.
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    set((state) => addTab(state, tab))
    // Opening a collection shows its newest documents at once, or runs its default query
    // (features/saved-queries.md). That automatic run is not recorded in the history.
    const defaultQuery = defaultQueryFor(ref)
    skipNextRecord(tab.id)
    updateQueryTab(tab.id, (s) => ({
      ...s,
      fields: defaultQuery
        ? queryToFields(defaultQuery.query)
        : { ...s.fields, sort: OPEN_COLLECTION_SORT },
      autoRun: true
    }))
    return tab.id
  },

  openIndexesTab(ref) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'indexes' &&
        t.connectionId === ref.connectionId &&
        t.database === ref.database &&
        t.collection === ref.collection
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: IndexesTab = {
      id: newTabId(),
      kind: 'indexes',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  openAggregationTab(ref, options = {}) {
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: AggregationTab = {
      id: newTabId(),
      kind: 'aggregation',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    const stages = options.stages ?? [createStage('$match', '{}')]
    updateAggregationTab(tab.id, (s) => ({
      ...replaceStages(s, stages),
      autoRun: options.autoRun === true
    }))
    set((state) => addTab(state, tab))
    return tab.id
  },

  openShellTab(ref, options = {}) {
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: ShellTab = {
      id: newTabId(),
      kind: 'shell',
      connectionId: ref.connectionId,
      database: ref.database,
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    updateShellTab(tab.id, () => createShellTabState(options.text ?? ''))
    set((state) => addTab(state, tab))
    return tab.id
  },

  openServerStatusTab(connectionId) {
    const open = get().tabs.find(
      (t) => t.kind === 'serverStatus' && t.connectionId === connectionId
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const tab: ServerStatusTab = {
      id: newTabId(),
      kind: 'serverStatus',
      connectionId,
      database: 'admin',
      readOnly: initialReadOnly(connectionId)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  openProfilerTab(ref) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'profiler' && t.connectionId === ref.connectionId && t.database === ref.database
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const tab: ProfilerTab = {
      id: newTabId(),
      kind: 'profiler',
      connectionId: ref.connectionId,
      database: ref.database,
      readOnly: initialReadOnly(ref.connectionId)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  openGridFsTab(ref) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'gridfs' &&
        t.connectionId === ref.connectionId &&
        t.database === ref.database &&
        t.bucket === ref.bucket
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: GridFsTab = {
      id: newTabId(),
      kind: 'gridfs',
      connectionId: ref.connectionId,
      database: ref.database,
      bucket: ref.bucket,
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    initGridFsTab(tab.id)
    set((state) => addTab(state, tab))
    return tab.id
  },

  openDatabaseStatsTab(ref) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'databaseStats' &&
        t.connectionId === ref.connectionId &&
        t.database === ref.database
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const tab: DatabaseStatsTab = {
      id: newTabId(),
      kind: 'databaseStats',
      connectionId: ref.connectionId,
      database: ref.database,
      readOnly: initialReadOnly(ref.connectionId)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  openCollectionStatsTab(ref) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'collectionStats' &&
        t.connectionId === ref.connectionId &&
        t.database === ref.database &&
        t.collection === ref.collection
    )
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const tab: CollectionStatsTab = {
      id: newTabId(),
      kind: 'collectionStats',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      readOnly: initialReadOnly(ref.connectionId)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  openSchemaTab(ref, options = {}) {
    const open = get().tabs.find(
      (t) =>
        t.kind === 'schema' &&
        t.connectionId === ref.connectionId &&
        t.database === ref.database &&
        t.collection === ref.collection
    )
    const id = open?.id ?? newTabId()
    if (options.filter !== undefined) setSchemaFilter(id, options.filter)
    if (open) {
      set({ activeTabId: open.id })
      return open.id
    }
    const tab: SchemaTab = {
      id,
      kind: 'schema',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      readOnly: initialReadOnly(ref.connectionId)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  setShellDatabase(id, database) {
    set((state) => {
      const tabs = state.tabs.map((t) =>
        t.id === id && t.kind === 'shell' && t.database !== database ? { ...t, database } : t
      )
      return tabs.some((t, i) => t !== state.tabs[i]) ? { tabs } : state
    })
  },

  openUsersTab(ref) {
    const open = get().tabs.find((t) => t.kind === 'users' && t.connectionId === ref.connectionId)
    if (open) {
      set((state) => ({
        activeTabId: open.id,
        tabs: state.tabs.map((t) =>
          t.id === open.id && t.kind === 'users' && t.database !== ref.database
            ? { ...t, database: ref.database }
            : t
        )
      }))
      return open.id
    }
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: UsersTab = {
      id: newTabId(),
      kind: 'users',
      connectionId: ref.connectionId,
      database: ref.database,
      readOnly:
        (saved?.config.appearance.readOnlyByDefault ?? false) ||
        !canWrite(useAppMode.getState(), saved)
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  setUsersScope(id, database) {
    set((state) => {
      const tabs = state.tabs.map((t) =>
        t.id === id && t.kind === 'users' && t.database !== database ? { ...t, database } : t
      )
      return tabs.some((t, i) => t !== state.tabs[i]) ? { tabs } : state
    })
  },

  closeTab(id) {
    set((state) => closeTabById(state, id))
    cleanUpClosedTab(id)
  },

  closeTabs(ids, activate) {
    const closing = new Set(ids)
    const closed = get().tabs.filter((t) => closing.has(t.id))
    if (closed.length === 0) return
    set((state) => closeTabsById(state, closing, activate))
    for (const tab of closed) cleanUpClosedTab(tab.id)
  },

  closeConnectionTabs(connectionId) {
    const shells = get().tabs.filter((t) => t.kind === 'shell' && t.connectionId === connectionId)
    set((state) => removeTabs(state, (t) => t.connectionId === connectionId))
    for (const tab of shells) closeShellSession(tab.id)
  },

  activateTab(id) {
    if (get().tabs.some((t) => t.id === id)) set({ activeTabId: id })
  },

  cycleTabs(step) {
    const id = cycleTabId(get(), step)
    if (id) set({ activeTabId: id })
  },

  moveTab(fromIndex, toIndex) {
    set((state) => {
      const tabs = moveTabIndex(state.tabs, fromIndex, toIndex)
      return tabs === state.tabs ? state : { tabs }
    })
  },

  setReadOnly(id, readOnly) {
    set((state) => ({ tabs: setTabReadOnly(state.tabs, id, readOnly) }))
  },

  addSnapshots(snapshots, options = {}) {
    const { snapshots: resolved, renamed } = resolveIdCollisions(
      snapshots,
      get().tabs.map((t) => t.id),
      newTabId
    )
    if (resolved.length === 0) return []
    for (const snapshot of resolved) {
      // A restored tab never refreshes on its own (features/auto-refresh.md).
      disposeAutoRefresh(snapshot.tab.id)
      if (snapshot.tab.kind === 'aggregation') {
        restoreAggregationSnapshot(snapshot.tab.id, snapshot.state)
      } else if (snapshot.tab.kind === 'shell') {
        restoreShellSnapshot(snapshot.tab.id, snapshot.state)
      } else if (snapshot.tab.kind === 'gridfs') {
        restoreGridFsSnapshot(snapshot.tab.id, snapshot.state)
      } else if (!STATELESS_TAB_KINDS.includes(snapshot.tab.kind)) {
        // Users and roles, server status, profiler, statistics and schema tabs keep no
        // per-tab state: their scope is in the tab itself.
        restoreFromSnapshot(snapshot.tab.id, snapshot.state)
      }
    }
    const active = options.activeTabId
      ? (renamed.get(options.activeTabId) ?? options.activeTabId)
      : null
    set((state) =>
      insertTabs(
        state,
        resolved.map((s) => s.tab),
        options.index,
        active
      )
    )
    return resolved.map((s) => s.tab.id)
  },

  removeMovedTab(id) {
    set((state) => closeTabById(state, id))
    // The other window starts its own shell (session variables are not carried over).
    closeShellSession(id)
    disposeAutoRefresh(id)
    disposeInsightsTab(id)
  }
}))

/** A tab and its query state as plain JSON, or null when the tab does not exist. */
export function snapshotTab(id: string): TabSnapshot | null {
  const tab = useTabsStore.getState().tabs.find((t) => t.id === id)
  if (!tab) return null
  const state =
    tab.kind === 'aggregation'
      ? toAggregationSnapshotState(tab.id)
      : tab.kind === 'shell'
        ? toShellSnapshotState(tab.id)
        : STATELESS_TAB_KINDS.includes(tab.kind)
          ? null
          : tab.kind === 'gridfs'
            ? toGridFsSnapshotState(tab.id)
            : toSnapshotState(tab.id)
  return { tab: tabToJson(tab), state }
}

/** The active tab, or null. */
export function useActiveTab(): Tab | null {
  return useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null)
}

/** Called with a connection's tabs (as snapshots) right before they are closed. */
export type ConnectionTabsClosing = (
  connectionId: string,
  tabs: TabSnapshot[],
  activeTabId: string | null
) => void

/**
 * Closes the tabs of a connection when it goes from live to disconnected. `onClosing`
 * receives their snapshots first (to offer them again on reconnect). Call once at
 * start-up; returns the unsubscribe function.
 */
/** Server mode: the connection closed because the user lost access to it. */
export function isLostAccess(
  state: Pick<ConnectionsState, 'saved' | 'statuses'>,
  connectionId: string
): boolean {
  if (!isServerMode()) return false
  return (
    state.statuses[connectionId]?.reason === 'accessRevoked' ||
    !state.saved.some((c) => c.config.id === connectionId)
  )
}

export function startTabsConnectionSync(onClosing?: ConnectionTabsClosing): () => void {
  let previous = useConnectionsStore.getState().statuses
  return useConnectionsStore.subscribe((state) => {
    if (state.statuses === previous) return
    const closed = disconnectedConnections(previous, state.statuses)
    previous = state.statuses
    for (const id of closed) {
      // Server mode: a connection the user lost access to keeps its tabs, which show that
      // access was lost (TabContent) instead of disappearing (and are not remembered as
      // recent tabs). The server marks the revocation; the list may also already lack it.
      if (isLostAccess(state, id)) continue
      const tabs = useTabsStore.getState()
      const own = tabs.tabs.filter((t) => t.connectionId === id)
      if (own.length > 0 && onClosing) {
        const snapshots = own
          .map((t) => snapshotTab(t.id))
          .filter((s): s is TabSnapshot => s !== null)
        const active = own.some((t) => t.id === tabs.activeTabId) ? tabs.activeTabId : null
        onClosing(id, snapshots, active)
      }
      tabs.closeConnectionTabs(id)
    }
  })
}
