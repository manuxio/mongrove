import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'

export type TabKind = 'query' | 'indexes' | 'aggregation' | 'shell' | 'users'

/** A tab in the main area (§3). Future kinds: gridfs. */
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

/** Tabs bound to one collection. */
export type CollectionTab = QueryTab | IndexesTab | AggregationTab

export type Tab = CollectionTab | ShellTab | UsersTab

/** The tab's collection, or null for tabs without one (SmartShell, Users and roles). */
export function tabCollection(tab: Tab): string | null {
  return tab.kind === 'shell' || tab.kind === 'users' ? null : tab.collection
}
