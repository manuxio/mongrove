import type { Tab } from '../tabs/types'
import { loadKeys, type GroupKind, type LoadState, type TreeData } from './tree-model'

/**
 * The tree follows the selected tab (features/tree-follows-tab.md): what a tab stands for in
 * the side tree, and the steps to show it (expand the ancestors as their data arrive, then
 * select the node). Pure: no React, no store.
 */
export type RevealTarget =
  | { kind: 'collection'; connectionId: string; database: string; collection: string }
  | { kind: 'bucket'; connectionId: string; database: string; bucket: string }
  | { kind: 'database'; connectionId: string; database: string }
  | { kind: 'serverStatus'; connectionId: string }
  | { kind: 'users'; connectionId: string }

/** The node a tab stands for; null when it has none (Users and roles of every database). */
export function revealTargetOfTab(tab: Tab): RevealTarget | null {
  const { connectionId, database } = tab
  switch (tab.kind) {
    case 'query':
    case 'indexes':
    case 'aggregation':
    case 'collectionStats':
    case 'schema':
      return { kind: 'collection', connectionId, database, collection: tab.collection }
    case 'gridfs':
      return { kind: 'bucket', connectionId, database, bucket: tab.bucket }
    case 'shell':
    case 'profiler':
    case 'databaseStats':
      return { kind: 'database', connectionId, database }
    case 'serverStatus':
      return { kind: 'serverStatus', connectionId }
    case 'users':
      return database === ''
        ? { kind: 'users', connectionId }
        : { kind: 'database', connectionId, database }
  }
}

export interface RevealStep {
  /** Node ids to expand (ancestors of the node, outermost first). */
  expand: string[]
  /** Node to select, or null while the data needed to find it are still loading. */
  select: string | null
  /** True when `select` is the final answer: the reveal ends once it is shown. */
  final: boolean
}

/** Same encoding as the tree's node ids (tree-model.ts). */
const id = (...path: string[]): string => JSON.stringify(path)

/** A bucket stands for its `<bucket>.files` and `<bucket>.chunks` collections. */
function bucketOf(collection: string, buckets: readonly string[]): string | undefined {
  const match = /^(.+)\.(files|chunks)$/.exec(collection)
  return match && buckets.includes(match[1] ?? '') ? match[1] : undefined
}

/**
 * The next step towards `target` with the data loaded so far. When a node is missing (the
 * database or collection was dropped) or its data failed to load, the closest ancestor is
 * selected instead.
 */
export function revealStep(
  target: RevealTarget,
  data: TreeData,
  loads: Readonly<Record<string, LoadState>>,
  connected: boolean
): RevealStep {
  const { connectionId } = target
  const conn = id('conn', connectionId)
  if (!connected) return { expand: [], select: conn, final: true }

  const failed = (key: string): boolean => loads[key]?.state === 'error'
  const dbsKey = loadKeys.databases(connectionId)
  const databases = data.databases[dbsKey]
  if (!databases) {
    return failed(dbsKey)
      ? { expand: [], select: conn, final: true }
      : { expand: [conn], select: null, final: false }
  }

  if (target.kind === 'serverStatus' || target.kind === 'users') {
    const entry = target.kind === 'users' ? 'users' : 'status'
    return { expand: [conn], select: id(entry, connectionId), final: true }
  }

  const { database } = target
  const db = id('db', connectionId, database)
  if (!databases.some((d) => d.name === database)) {
    return { expand: [conn], select: conn, final: true }
  }
  if (target.kind === 'database') return { expand: [conn], select: db, final: true }

  const contentsKey = loadKeys.contents(connectionId, database)
  const contents = data.contents[contentsKey]
  if (!contents) {
    return failed(contentsKey)
      ? { expand: [conn], select: db, final: true }
      : { expand: [conn, db], select: null, final: false }
  }

  const inGroup = (group: GroupKind, node: string): RevealStep => ({
    expand: [conn, db, id('group', connectionId, database, group)],
    select: node,
    final: true
  })
  const bucket =
    target.kind === 'bucket' ? target.bucket : bucketOf(target.collection, contents.gridFsBuckets)
  if (bucket !== undefined && contents.gridFsBuckets.includes(bucket)) {
    return inGroup('gridfs', id('bucket', connectionId, database, bucket))
  }
  if (target.kind === 'collection') {
    const { collection } = target
    const node = id('coll', connectionId, database, collection)
    if (contents.collections.some((c) => c.name === collection)) return inGroup('collections', node)
    if (contents.system.some((c) => c.name === collection)) return inGroup('system', node)
  }
  return { expand: [conn, db], select: db, final: true }
}
