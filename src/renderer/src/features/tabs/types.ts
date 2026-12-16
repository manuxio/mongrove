import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef } from '@shared/types/explorer'

export type TabKind = 'query' | 'indexes' | 'aggregation' | 'shell' | 'gridfs'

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

export type Tab = CollectionTab | ShellTab | GridFsTab

export function isCollectionTab(tab: Tab): tab is CollectionTab {
  return tab.kind === 'query' || tab.kind === 'indexes' || tab.kind === 'aggregation'
}

/**
 * The tab's collection, or null for tabs without one (SmartShell). A GridFS tab counts as
 * its `<bucket>.files` collection (close actions, history scope).
 */
export function tabCollection(tab: Tab): string | null {
  if (tab.kind === 'gridfs') return `${tab.bucket}.files`
  return isCollectionTab(tab) ? tab.collection : null
}
