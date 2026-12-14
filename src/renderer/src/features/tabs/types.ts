import type { CollectionRef } from '@shared/types/explorer'

export type TabKind = 'query'

/** A tab in the main area (§3). Future kinds: shell, aggregation, gridfs. */
export interface QueryTab extends CollectionRef {
  id: string
  kind: 'query'
  /** True while editing is locked (connection "open read-only" default; unlock per tab). */
  readOnly: boolean
}

export type Tab = QueryTab
