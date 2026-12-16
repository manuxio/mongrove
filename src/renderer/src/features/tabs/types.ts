import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'

export type TabKind = 'query' | 'indexes' | 'aggregation' | 'shell' | 'serverStatus' | 'profiler'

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

/** Tabs bound to one collection. */
export type CollectionTab = QueryTab | IndexesTab | AggregationTab

/** Tabs bound to a connection or database, without a collection. */
export type NoCollectionTab = ShellTab | ServerStatusTab | ProfilerTab

export type Tab = CollectionTab | NoCollectionTab

/** True for tabs without a collection (SmartShell, server status, profiler). */
export function isNoCollectionTab(tab: Tab): tab is NoCollectionTab {
  return tab.kind === 'shell' || tab.kind === 'serverStatus' || tab.kind === 'profiler'
}

/** The tab's collection, or null for tabs without one (SmartShell, server status, profiler). */
export function tabCollection(tab: Tab): string | null {
  return isNoCollectionTab(tab) ? null : tab.collection
}
