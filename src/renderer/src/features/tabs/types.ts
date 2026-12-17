import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'

export type TabKind =
  | 'query'
  | 'indexes'
  | 'aggregation'
  | 'shell'
  | 'gridfs'
  | 'users'
  | 'serverStatus'
  | 'profiler'
  | 'databaseStats'
  | 'collectionStats'
  | 'schema'

/** A tab in the main area (§3). */
export interface QueryTab extends CollectionRef {
  id: string
  kind: 'query'
  /** True while editing is locked (connection "open read-only" default; unlock per tab). */
  readOnly: boolean
}

/** Index management of a collection (features/indexes.md). */
export interface IndexesTab extends CollectionRef {
  id: string
  kind: 'indexes'
  /** True while create / drop / hide are locked (same rules as a query tab). */
  readOnly: boolean
}

/** Aggregation editor on a collection (PROJECT.md §5, features/aggregation-editor.md). */
export interface AggregationTab extends CollectionRef {
  id: string
  kind: 'aggregation'
  /** True while $out / $merge runs are locked (same rules as a query tab). */
  readOnly: boolean
}

/**
 * SmartShell on a connection (PROJECT.md §6, features/smartshell.md). It has no collection:
 * `database` is the shell's current database (`use <db>` changes it).
 */
export interface ShellTab extends DatabaseRef {
  id: string
  kind: 'shell'
  /** True while the shell runs with the read-only guard (same rules as a query tab). */
  readOnly: boolean
}

/**
 * Server status of a connection (features/server-status.md). It has no collection;
 * `database` is always `admin`, where the status commands run. One tab per connection.
 */
export interface ServerStatusTab extends DatabaseRef {
  id: string
  kind: 'serverStatus'
  /** True while Kill is locked (same rules as a query tab). */
  readOnly: boolean
}

/** Profiler and slow queries of a database (features/profiler.md). One tab per database. */
export interface ProfilerTab extends DatabaseRef {
  id: string
  kind: 'profiler'
  /** True while the profiling level and index creation are locked. */
  readOnly: boolean
}

/** Scope of a Users and roles tab that lists every database. */
export const ALL_DATABASES = ''

/**
 * MongoDB users and roles of a connection (PROJECT.md §11, features/users-and-roles.md). It
 * has no collection: `database` is the scope of the lists, or `ALL_DATABASES` ('').
 */
export interface UsersTab extends DatabaseRef {
  id: string
  kind: 'users'
  /** True while creating, changing and dropping users and roles is locked. */
  readOnly: boolean
}

/**
 * Files of a GridFS bucket (PROJECT.md §9, features/gridfs.md). It has no collection: the
 * bucket stands for its two collections (`<bucket>.files`, `<bucket>.chunks`).
 */
export interface GridFsTab extends DatabaseRef {
  id: string
  kind: 'gridfs'
  bucket: string
  /** True while upload, rename and delete are locked (same rules as a query tab). */
  readOnly: boolean
}

/** Statistics of a database (features/database-statistics.md). One tab per database. */
export interface DatabaseStatsTab extends DatabaseRef {
  id: string
  kind: 'databaseStats'
  /** No write actions; kept for the common tab model. */
  readOnly: boolean
}

/** Statistics of a collection (features/database-statistics.md). One tab per collection. */
export interface CollectionStatsTab extends CollectionRef {
  id: string
  kind: 'collectionStats'
  readOnly: boolean
}

/** Schema analysis of a collection (features/schema-analysis.md). One tab per collection. */
export interface SchemaTab extends CollectionRef {
  id: string
  kind: 'schema'
  readOnly: boolean
}

/** Tabs bound to one collection. */
export type CollectionTab = QueryTab | IndexesTab | AggregationTab | CollectionStatsTab | SchemaTab

export type Tab =
  CollectionTab | ShellTab | GridFsTab | UsersTab | ServerStatusTab | ProfilerTab | DatabaseStatsTab

/** Collection tab kinds (snapshot parsing). */
export const COLLECTION_TAB_KINDS: readonly CollectionTab['kind'][] = [
  'query',
  'indexes',
  'aggregation',
  'collectionStats',
  'schema'
]

/**
 * Tab kinds without per-tab state in a snapshot: their scope is in the tab itself and they
 * load fresh data when shown (or, for statistics and schema, when asked).
 */
export const STATELESS_TAB_KINDS: readonly TabKind[] = [
  'users',
  'serverStatus',
  'profiler',
  'databaseStats',
  'collectionStats',
  'schema'
]

export function isCollectionTab(tab: Tab): tab is CollectionTab {
  return (COLLECTION_TAB_KINDS as readonly string[]).includes(tab.kind)
}

/**
 * The tab's collection, or null for tabs without one (SmartShell, Users and roles, server
 * status, profiler). A GridFS tab counts as its `<bucket>.files` collection (close actions,
 * history scope).
 */
export function tabCollection(tab: Tab): string | null {
  if (tab.kind === 'gridfs') return `${tab.bucket}.files`
  return isCollectionTab(tab) ? tab.collection : null
}
