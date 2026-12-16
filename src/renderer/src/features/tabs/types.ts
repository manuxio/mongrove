import type { CollectionRef } from '@shared/types/explorer'

export type TabKind = 'query' | 'indexes' | 'aggregation'

/** A tab in the main area (§3). Future kinds: shell, gridfs. */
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

export type Tab = QueryTab | IndexesTab | AggregationTab
