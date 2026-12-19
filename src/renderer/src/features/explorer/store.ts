import { create } from 'zustand'
import { useConnectionsStore } from '../connections/store'
import { useTabsStore } from '../tabs/store'
import { disconnectedConnections } from '../tabs/tabs-logic'
import { revealTargetOfTab, type RevealTarget } from './reveal'
import { toErrorInfo } from './errors'
import {
  keyInScope,
  refreshScope,
  type LoadState,
  type TreeData,
  type TreeNode
} from './tree-model'

export const TREE_TEXT_SIZES = 3
const TEXT_SIZE_KEY = 'mongrove.explorer.textSize'
const DEFAULT_TEXT_SIZE = 1

function readTextSize(): number {
  try {
    const value = Number(window.localStorage.getItem(TEXT_SIZE_KEY))
    return Number.isInteger(value) && value >= 0 && value < TREE_TEXT_SIZES
      ? value
      : DEFAULT_TEXT_SIZE
  } catch {
    return DEFAULT_TEXT_SIZE
  }
}

interface ExplorerState extends TreeData {
  loads: Record<string, LoadState>
  expanded: Record<string, boolean>
  selectedId: string | null
  filter: string
  /** 0 small, 1 normal, 2 large (aA button). Persisted. */
  textSize: number
  /** Node the tree is revealing for the selected tab (features/tree-follows-tab.md). */
  revealTarget: RevealTarget | null

  setFilter: (filter: string) => void
  select: (id: string | null) => void
  setExpanded: (id: string, expanded: boolean) => void
  toggle: (id: string) => void
  cycleTextSize: () => void
  /** Expands the tree down to `target` as its data load, then selects and scrolls to it. */
  reveal: (target: RevealTarget | null) => void
  /** Fetches the data behind a load key (see `loadKeys`); no-op while already loading. */
  load: (key: string) => Promise<void>
  /** Drops the cached data of a node and below; expanded nodes reload on the next render. */
  refresh: (node: TreeNode) => void
  /** Forgets everything about a connection (after a disconnect). */
  forgetConnection: (connectionId: string) => void
}

function without<T>(record: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  const next: Record<string, T> = {}
  let changed = false
  for (const [k, v] of Object.entries(record)) {
    if (drop(k)) changed = true
    else next[k] = v
  }
  return changed ? next : record
}

async function fetchKey(key: string): Promise<Partial<TreeData>> {
  const [kind, connectionId, database, collection] = JSON.parse(key) as string[]
  if (!connectionId) throw new Error(`Invalid load key ${key}`)
  if (kind === 'dbs') {
    return { databases: { [key]: await window.api.explorer.listDatabases(connectionId) } }
  }
  if (kind === 'contents' && database !== undefined) {
    const contents = await window.api.explorer.databaseContents({ connectionId, database })
    return { contents: { [key]: contents } }
  }
  if (kind === 'indexes' && database !== undefined && collection !== undefined) {
    const indexes = await window.api.explorer.listIndexes({ connectionId, database, collection })
    return { indexes: { [key]: indexes } }
  }
  throw new Error(`Invalid load key ${key}`)
}

/** Each refresh bumps the generation, so late answers of a stale request are dropped. */
const generations = new Map<string, number>()

export const useExplorerStore = create<ExplorerState>()((set, get) => ({
  databases: {},
  contents: {},
  indexes: {},
  loads: {},
  expanded: {},
  selectedId: null,
  filter: '',
  textSize: readTextSize(),
  revealTarget: null,

  setFilter(filter) {
    set({ filter })
  },

  select(id) {
    set({ selectedId: id })
  },

  setExpanded(id, expanded) {
    set((s) => (s.expanded[id] === expanded ? s : { expanded: { ...s.expanded, [id]: expanded } }))
  },

  toggle(id) {
    set((s) => ({ expanded: { ...s.expanded, [id]: s.expanded[id] !== true } }))
  },

  cycleTextSize() {
    const textSize = (get().textSize + 1) % TREE_TEXT_SIZES
    set({ textSize })
    try {
      window.localStorage.setItem(TEXT_SIZE_KEY, String(textSize))
    } catch {
      // Storage unavailable: the size still applies for this session.
    }
  },

  reveal(target) {
    set({ revealTarget: target })
  },

  async load(key) {
    if (get().loads[key]?.state === 'loading') return
    const generation = (generations.get(key) ?? 0) + 1
    generations.set(key, generation)
    set((s) => ({ loads: { ...s.loads, [key]: { state: 'loading' } } }))
    try {
      const result = await fetchKey(key)
      if (generations.get(key) !== generation) return
      set((s) => ({
        databases: result.databases ? { ...s.databases, ...result.databases } : s.databases,
        contents: result.contents ? { ...s.contents, ...result.contents } : s.contents,
        indexes: result.indexes ? { ...s.indexes, ...result.indexes } : s.indexes,
        loads: without(s.loads, (k) => k === key)
      }))
    } catch (error) {
      if (generations.get(key) !== generation) return
      set((s) => ({ loads: { ...s.loads, [key]: { state: 'error', ...toErrorInfo(error) } } }))
    }
  },

  refresh(node) {
    const scope = refreshScope(node)
    const drop = (key: string): boolean => keyInScope(key, scope)
    for (const key of generations.keys()) if (drop(key)) generations.delete(key)
    set((s) => ({
      databases: without(s.databases, drop),
      contents: without(s.contents, drop),
      indexes: without(s.indexes, drop),
      loads: without(s.loads, drop)
    }))
  },

  forgetConnection(connectionId) {
    const drop = (key: string): boolean => keyInScope(key, [connectionId])
    for (const key of generations.keys()) if (drop(key)) generations.delete(key)
    // Node ids are JSON paths too, with the connection id as second segment.
    const ownsNode = drop
    set((s) => ({
      databases: without(s.databases, drop),
      contents: without(s.contents, drop),
      indexes: without(s.indexes, drop),
      loads: without(s.loads, drop),
      expanded: without(s.expanded, ownsNode),
      selectedId: s.selectedId && ownsNode(s.selectedId) ? null : s.selectedId,
      revealTarget: s.revealTarget?.connectionId === connectionId ? null : s.revealTarget
    }))
  }
}))

/**
 * Drops the cached tree of a connection when it is disconnected. Call once at start-up;
 * returns the unsubscribe function.
 */
export function startExplorerConnectionSync(): () => void {
  let previous = useConnectionsStore.getState().statuses
  return useConnectionsStore.subscribe((state) => {
    if (state.statuses === previous) return
    const closed = disconnectedConnections(previous, state.statuses)
    previous = state.statuses
    for (const id of closed) useExplorerStore.getState().forgetConnection(id)
  })
}

/**
 * The tree follows the selected tab (features/tree-follows-tab.md): each time another tab is
 * selected, its collection, bucket, database or connection entry is revealed. Call once at
 * start-up; returns the unsubscribe function.
 */
export function startExplorerTabSync(): () => void {
  return useTabsStore.subscribe((state, previous) => {
    if (state.activeTabId === previous.activeTabId || state.activeTabId === null) return
    const tab = state.tabs.find((t) => t.id === state.activeTabId)
    if (tab) useExplorerStore.getState().reveal(revealTargetOfTab(tab))
  })
}
