import type {
  CollectionInfo,
  CollectionRef,
  CollectionType,
  DatabaseContents,
  DatabaseInfo,
  IndexInfo
} from '@shared/types/explorer'

/**
 * Pure model of the side tree (PROJECT.md §2): builds the node tree from the cached server
 * data and flattens it into the visible rows (expansion, lazy loading, search filter).
 * Nothing here touches React, i18n or IPC.
 */

export type GroupKind = 'collections' | 'gridfs' | 'system'

interface NodeBase {
  /** Stable, unique id (JSON-encoded path, safe for any database/collection name). */
  id: string
  /** Name used by the search filter and "Copy name" ('' for groups). */
  name: string
  /** `null` while the children are not loaded yet. */
  children: TreeNode[] | null
  /** Cache key of the data this node needs when expanded, if any. */
  loadKey: string | null
  /** Whether the data behind `loadKey` is in the cache. */
  loaded: boolean
}

export interface ConnectionNode extends NodeBase {
  kind: 'connection'
  connectionId: string
  connected: boolean
}

export interface DatabaseNode extends NodeBase {
  kind: 'database'
  connectionId: string
  database: string
}

export interface GroupNode extends NodeBase {
  kind: 'group'
  group: GroupKind
  connectionId: string
  database: string
  count: number
}

export interface CollectionNode extends NodeBase {
  kind: 'collection'
  ref: CollectionRef
  collectionType: CollectionType
  system: boolean
}

export interface BucketNode extends NodeBase {
  kind: 'bucket'
  connectionId: string
  database: string
}

export interface IndexesNode extends NodeBase {
  kind: 'indexes'
  ref: CollectionRef
  /** Undefined until the indexes are loaded. */
  count: number | undefined
}

export interface IndexNode extends NodeBase {
  kind: 'index'
  ref: CollectionRef
  index: IndexInfo
}

export interface HistoryNode extends NodeBase {
  kind: 'history'
  ref: CollectionRef
}

/** *Server status* under a connection (PROJECT.md §2, features/server-status.md). */
export interface ServerStatusNode extends NodeBase {
  kind: 'serverStatus'
  connectionId: string
}

/** *Users and roles* under a connection (PROJECT.md §2, §11): opens the users tab. */
export interface UsersNode extends NodeBase {
  kind: 'users'
  connectionId: string
}

export type TreeNode =
  | ServerStatusNode
  | UsersNode
  | ConnectionNode
  | DatabaseNode
  | GroupNode
  | CollectionNode
  | BucketNode
  | IndexesNode
  | IndexNode
  | HistoryNode

export const loadKeys = {
  databases: (connectionId: string): string => JSON.stringify(['dbs', connectionId]),
  contents: (connectionId: string, database: string): string =>
    JSON.stringify(['contents', connectionId, database]),
  indexes: (ref: CollectionRef): string =>
    JSON.stringify(['indexes', ref.connectionId, ref.database, ref.collection])
}

/** Server data cached by the explorer store, keyed by `loadKeys`. */
export interface TreeData {
  databases: Record<string, DatabaseInfo[]>
  contents: Record<string, DatabaseContents>
  indexes: Record<string, IndexInfo[]>
}

export interface TreeConnection {
  connectionId: string
  name: string
  connected: boolean
}

const nodeId = (...path: string[]): string => JSON.stringify(path)

function collectionNode(
  connectionId: string,
  database: string,
  info: CollectionInfo,
  system: boolean,
  data: TreeData
): CollectionNode {
  const ref: CollectionRef = { connectionId, database, collection: info.name }
  const id = nodeId('coll', connectionId, database, info.name)
  const history: HistoryNode = {
    kind: 'history',
    id: nodeId('history', connectionId, database, info.name),
    name: '',
    ref,
    children: [],
    loadKey: null,
    loaded: true
  }
  // Views have no indexes of their own.
  if (info.type === 'view') {
    return {
      kind: 'collection',
      id,
      name: info.name,
      ref,
      collectionType: info.type,
      system,
      children: [history],
      loadKey: null,
      loaded: true
    }
  }
  const key = loadKeys.indexes(ref)
  const indexes = data.indexes[key]
  const indexesNode: IndexesNode = {
    kind: 'indexes',
    id: nodeId('indexes', connectionId, database, info.name),
    name: '',
    ref,
    count: indexes?.length,
    children:
      indexes?.map((index) => ({
        kind: 'index',
        id: nodeId('index', connectionId, database, info.name, index.name),
        name: index.name,
        ref,
        index,
        children: [],
        loadKey: null,
        loaded: true
      })) ?? null,
    loadKey: key,
    loaded: indexes !== undefined
  }
  return {
    kind: 'collection',
    id,
    name: info.name,
    ref,
    collectionType: info.type,
    system,
    children: [indexesNode, history],
    loadKey: key,
    loaded: indexes !== undefined
  }
}

function databaseChildren(
  connectionId: string,
  database: string,
  contents: DatabaseContents,
  data: TreeData
): GroupNode[] {
  const group = (kind: GroupKind, children: TreeNode[]): GroupNode => ({
    kind: 'group',
    group: kind,
    id: nodeId('group', connectionId, database, kind),
    name: '',
    connectionId,
    database,
    count: children.length,
    children,
    loadKey: null,
    loaded: true
  })
  return [
    group(
      'collections',
      contents.collections.map((c) => collectionNode(connectionId, database, c, false, data))
    ),
    group(
      'gridfs',
      contents.gridFsBuckets.map((bucket) => ({
        kind: 'bucket',
        id: nodeId('bucket', connectionId, database, bucket),
        name: bucket,
        connectionId,
        database,
        children: [],
        loadKey: null,
        loaded: true
      }))
    ),
    group(
      'system',
      contents.system.map((c) => collectionNode(connectionId, database, c, true, data))
    )
  ]
}

/**
 * The connection's own entries, shown before its databases: *Server status*, then *Users and
 * roles*.
 */
function connectionEntries(connectionId: string): TreeNode[] {
  const serverStatus: ServerStatusNode = {
    kind: 'serverStatus',
    id: nodeId('status', connectionId),
    name: '',
    connectionId,
    children: [],
    loadKey: null,
    loaded: true
  }
  const users: UsersNode = {
    kind: 'users',
    id: nodeId('users', connectionId),
    name: '',
    connectionId,
    children: [],
    loadKey: null,
    loaded: true
  }
  return [serverStatus, users]
}

/** Builds the tree of open connections from the cached data. */
export function buildTree(connections: TreeConnection[], data: TreeData): ConnectionNode[] {
  return connections.map(({ connectionId, name, connected }) => {
    const key = loadKeys.databases(connectionId)
    const databases = connected ? data.databases[key] : undefined
    return {
      kind: 'connection',
      id: nodeId('conn', connectionId),
      name,
      connectionId,
      connected,
      loadKey: connected ? key : null,
      loaded: databases !== undefined,
      children: connected
        ? databases
          ? [
              ...connectionEntries(connectionId),
              ...databases.map((db): DatabaseNode => {
                const contentsKey = loadKeys.contents(connectionId, db.name)
                const contents = data.contents[contentsKey]
                return {
                  kind: 'database',
                  id: nodeId('db', connectionId, db.name),
                  name: db.name,
                  connectionId,
                  database: db.name,
                  loadKey: contentsKey,
                  loaded: contents !== undefined,
                  children: contents
                    ? databaseChildren(connectionId, db.name, contents, data)
                    : null
                }
              })
            ]
          : null
        : []
    }
  })
}

/** Whether a node can be expanded (shows + / −). */
export function isExpandable(node: TreeNode): boolean {
  if (node.kind === 'connection') return node.connected
  if (node.children === null) return node.loadKey !== null
  return node.children.length > 0
}

export type LoadState = { state: 'loading' } | { state: 'error'; code: string; message: string }

export type TreeRow =
  | {
      type: 'node'
      node: TreeNode
      depth: number
      parentId: string | null
      expanded: boolean
      expandable: boolean
    }
  | {
      type: 'status'
      /** Id of the node whose children are loading or failed. */
      id: string
      ownerId: string
      /** The load key to retry. */
      loadKey: string
      depth: number
      load: LoadState
    }

export interface FlattenOptions {
  expanded: Readonly<Record<string, boolean>>
  loads: Readonly<Record<string, LoadState>>
  /** Search text; empty for no filter. */
  filter: string
}

export interface FlattenResult {
  rows: TreeRow[]
  /** Load keys of expanded nodes whose data is neither loaded, loading nor failed. */
  pending: string[]
}

/** Nodes the search can match: named things, not groups or placeholders. */
function isFilterable(node: TreeNode): boolean {
  return node.name !== ''
}

/**
 * Flattens the tree into visible rows. With a filter, a node is shown when it matches, when
 * one of its loaded descendants matches (its ancestors are then shown expanded) or when an
 * ancestor matches (normal expansion applies below a match).
 */
export function flattenTree(roots: TreeNode[], options: FlattenOptions): FlattenResult {
  const query = options.filter.trim().toLowerCase()
  const pending = new Set<string>()

  const visit = (
    node: TreeNode,
    depth: number,
    parentId: string | null,
    ancestorMatched: boolean
  ): { rows: TreeRow[]; containsMatch: boolean } => {
    const selfMatch = query !== '' && isFilterable(node) && node.name.toLowerCase().includes(query)
    const below = ancestorMatched || selfMatch

    const childResults = (node.children ?? []).map((child) =>
      visit(child, depth + 1, node.id, below)
    )
    const descendantMatch = childResults.some((r) => r.containsMatch)
    const containsMatch = selfMatch || descendantMatch
    if (query !== '' && !containsMatch && !ancestorMatched) return { rows: [], containsMatch }

    const expandable = isExpandable(node)
    const expanded =
      expandable && (options.expanded[node.id] === true || (query !== '' && descendantMatch))
    const rows: TreeRow[] = [{ type: 'node', node, depth, parentId, expanded, expandable }]
    if (!expanded) return { rows, containsMatch }

    if (node.loadKey !== null && !node.loaded) {
      const load = options.loads[node.loadKey]
      if (!load) pending.add(node.loadKey)
      // Status row only where the missing data are this node's own children.
      if (node.children === null) {
        rows.push({
          type: 'status',
          id: `${node.id}#status`,
          ownerId: node.id,
          loadKey: node.loadKey,
          depth: depth + 1,
          load: load ?? { state: 'loading' }
        })
      }
    }
    for (const r of childResults) rows.push(...r.rows)
    return { rows, containsMatch }
  }

  const rows: TreeRow[] = []
  for (const root of roots) rows.push(...visit(root, 0, null, false).rows)
  return { rows, pending: [...pending] }
}

/**
 * What "Refresh" on a node reloads: the path prefix (connection, database, collection) whose
 * cached data are dropped, the node's own data and everything below it.
 */
export function refreshScope(node: TreeNode): string[] {
  switch (node.kind) {
    case 'connection':
    case 'serverStatus':
    case 'users':
      return [node.connectionId]
    case 'database':
    case 'group':
    case 'bucket':
      return [node.connectionId, node.database]
    case 'collection':
    case 'indexes':
    case 'index':
    case 'history':
      return [node.ref.connectionId, node.ref.database, node.ref.collection]
  }
}

/** Whether a load key (see `loadKeys`) belongs to a refresh scope. */
export function keyInScope(key: string, scope: readonly string[]): boolean {
  const parts = JSON.parse(key) as unknown[]
  return scope.every((segment, i) => parts[i + 1] === segment)
}
