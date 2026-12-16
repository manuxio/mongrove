import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'

export type TabKind =
  'query' | 'indexes' | 'aggregation' | 'shell' | 'gridfs' | 'users' | 'serverStatus' | 'profiler'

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

/** Tabs bound to one collection. */
export type CollectionTab = QueryTab | IndexesTab | AggregationTab

export type Tab = CollectionTab | ShellTab | GridFsTab | UsersTab | ServerStatusTab | ProfilerTab

export function isCollectionTab(tab: Tab): tab is CollectionTab {
  return tab.kind === 'query' || tab.kind === 'indexes' || tab.kind === 'aggregation'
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
