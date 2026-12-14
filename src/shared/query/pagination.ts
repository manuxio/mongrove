/**
 * Pagination over the user's query (ARCHITECTURE decision 4): pages are windows of the result
 * set defined by the user's skip/limit. Page numbers are 0-based.
 */
import type { QueryText } from '../types/query'

export interface QueryWindow {
  /** Skip to send to the server (user skip + page offset). */
  skip: number
  /** Number of documents of this page (≥ 1). */
  limit: number
  /** True when the user's limit ends inside or at the end of this page (no next page). */
  endsAtUserLimit: boolean
}

/**
 * The server window for `page`, or null when the page starts at or after the user's limit.
 * `query.limit` 0 means no limit.
 */
export function effectiveWindow(
  query: Pick<QueryText, 'skip' | 'limit'>,
  page: number,
  pageSize: number
): QueryWindow | null {
  const offset = page * pageSize
  const skip = query.skip + offset
  if (query.limit <= 0) return { skip, limit: pageSize, endsAtUserLimit: false }
  const remaining = query.limit - offset
  if (remaining <= 0) return null
  return { skip, limit: Math.min(pageSize, remaining), endsAtUserLimit: remaining <= pageSize }
}

/**
 * Index of the last page for `total` documents (the count after the user's skip/limit).
 * 0 when there are no documents.
 */
export function lastPage(total: number, pageSize: number): number {
  if (total <= 0 || pageSize <= 0) return 0
  return Math.ceil(total / pageSize) - 1
}

/**
 * The numbers of the "Documents X to Y" counter, 1-based within the query's result set, or
 * null when the page is empty.
 */
export function documentRange(
  page: number,
  pageSize: number,
  returned: number
): { first: number; last: number } | null {
  if (returned <= 0) return null
  const first = page * pageSize + 1
  return { first, last: first + returned - 1 }
}
