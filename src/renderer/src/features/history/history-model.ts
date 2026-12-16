/**
 * Pure helpers of the query history UI (features/query-history.md): scopes, filters, search,
 * grouping by day and the texts shown, copied and loaded. No React, i18n or IPC here.
 */
import { buildCountShellCode, buildFindShellCode } from '@shared/query/shell-code'
import type { Environment } from '@shared/types/connection'
import type { HistoryEntry, HistoryEntryType } from '@shared/types/history'
import type { QueryText } from '@shared/types/query'
import type { QueryFields } from '../query/state'

export const HISTORY_SCOPES = ['collection', 'database', 'connection', 'all'] as const
export type HistoryScope = (typeof HISTORY_SCOPES)[number]

/** What the scope is relative to: the active tab, or the tree node the panel was opened from. */
export interface HistoryContext {
  connectionId: string
  database: string | null
  collection: string | null
}

export const DATE_FILTERS = ['any', 'today', 'week', 'month'] as const
export type DateFilter = (typeof DATE_FILTERS)[number]

export interface HistoryFilters {
  search: string
  type: HistoryEntryType | 'all'
  outcome: 'all' | 'success' | 'error'
  /** Only runs slower than `SLOW_THRESHOLD_MS`. */
  slowOnly: boolean
  /** Only entries saved to the saved queries (star). */
  savedOnly: boolean
  date: DateFilter
  environment: Environment | 'all'
}

export const SLOW_THRESHOLD_MS = 1000

export const DEFAULT_FILTERS: HistoryFilters = {
  search: '',
  type: 'all',
  outcome: 'all',
  slowOnly: false,
  savedOnly: false,
  date: 'any',
  environment: 'all'
}

/** The narrowest scope the context allows. */
export function defaultScope(context: HistoryContext | null): HistoryScope {
  if (!context) return 'all'
  if (context.collection !== null) return 'collection'
  if (context.database !== null) return 'database'
  return 'connection'
}

/** Whether a scope can be used with the context (collection scope needs a collection…). */
export function scopeAvailable(scope: HistoryScope, context: HistoryContext | null): boolean {
  if (scope === 'all') return true
  if (!context) return false
  if (scope === 'connection') return true
  if (scope === 'database') return context.database !== null
  return context.collection !== null
}

export function inScope(
  entry: HistoryEntry,
  scope: HistoryScope,
  context: HistoryContext | null
): boolean {
  if (scope === 'all' || !scopeAvailable(scope, context) || !context) return true
  if (entry.connectionId !== context.connectionId) return false
  if (scope === 'connection') return true
  if (entry.database !== context.database) return false
  return scope === 'database' || entry.collection === context.collection
}

/** Everything the text search looks in. */
function searchableText(entry: HistoryEntry): string {
  const parts = [
    entry.connectionName,
    entry.database ?? '',
    entry.collection ?? '',
    entry.text ?? '',
    entry.note ?? '',
    entry.error?.message ?? ''
  ]
  if (entry.query) {
    parts.push(entry.query.filter, entry.query.projection, entry.query.sort)
  }
  return parts.join('\n').toLowerCase()
}

export function matchesSearch(entry: HistoryEntry, search: string): boolean {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const text = searchableText(entry)
  return terms.every((term) => text.includes(term))
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

export function matchesDate(entry: HistoryEntry, filter: DateFilter, now: Date): boolean {
  if (filter === 'any') return true
  const at = Date.parse(entry.at)
  const today = startOfDay(now)
  const DAY = 24 * 60 * 60 * 1000
  if (filter === 'today') return at >= today
  if (filter === 'week') return at >= today - 6 * DAY
  return at >= today - 29 * DAY
}

/**
 * Entries in scope and matching the search and every filter except the type (so the type
 * chips can show their counts); `filterEntries` applies the type too.
 */
export function filterExceptType(
  entries: readonly HistoryEntry[],
  scope: HistoryScope,
  context: HistoryContext | null,
  filters: HistoryFilters,
  now: Date = new Date()
): HistoryEntry[] {
  return entries.filter(
    (entry) =>
      inScope(entry, scope, context) &&
      (filters.outcome === 'all' || entry.outcome === filters.outcome) &&
      (!filters.slowOnly || (entry.durationMs ?? 0) > SLOW_THRESHOLD_MS) &&
      (!filters.savedOnly || entry.savedQueryId !== null) &&
      (filters.environment === 'all' || entry.environment === filters.environment) &&
      matchesDate(entry, filters.date, now) &&
      matchesSearch(entry, filters.search)
  )
}

export function filterEntries(
  entries: readonly HistoryEntry[],
  scope: HistoryScope,
  context: HistoryContext | null,
  filters: HistoryFilters,
  now: Date = new Date()
): HistoryEntry[] {
  return filterExceptType(entries, scope, context, filters, now).filter(
    (entry) => filters.type === 'all' || entry.type === filters.type
  )
}

export function countByType(entries: readonly HistoryEntry[]): Map<HistoryEntryType, number> {
  const counts = new Map<HistoryEntryType, number>()
  for (const entry of entries) counts.set(entry.type, (counts.get(entry.type) ?? 0) + 1)
  return counts
}

/** Local calendar day of an entry (`YYYY-MM-DD`), for grouping. */
export function dayKey(iso: string): string {
  const date = new Date(iso)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export interface DayGroup {
  day: string
  entries: HistoryEntry[]
}

/** Groups entries (newest first) by local day, keeping the order. */
export function groupByDay(entries: readonly HistoryEntry[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const entry of entries) {
    const day = dayKey(entry.at)
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.entries.push(entry)
    else groups.push({ day, entries: [entry] })
  }
  return groups
}

/** Relative label of a day: today, yesterday, or null (show the date). */
export function relativeDay(day: string, now: Date): 'today' | 'yesterday' | null {
  if (day === dayKey(now.toISOString())) return 'today'
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  return day === dayKey(yesterday.toISOString()) ? 'yesterday' : null
}

/** The parts of a query shown after the filter, e.g. `sort { a: 1 }`. */
export interface QueryPart {
  /** MongoDB option name: not translated. */
  name: 'projection' | 'sort' | 'skip' | 'limit'
  value: string
}

export function queryParts(query: QueryText): QueryPart[] {
  const parts: QueryPart[] = []
  if (query.projection.trim() !== '') parts.push({ name: 'projection', value: query.projection })
  if (query.sort.trim() !== '') parts.push({ name: 'sort', value: query.sort })
  if (query.skip > 0) parts.push({ name: 'skip', value: String(query.skip) })
  if (query.limit > 0) parts.push({ name: 'limit', value: String(query.limit) })
  return parts
}

/** The filter as shown in the list (`{}` when empty). */
export function filterText(query: QueryText): string {
  return query.filter.trim() === '' ? '{}' : query.filter
}

/** Text put on the clipboard by "Copy": shell code when possible, else the text. */
export function copyTextOf(entry: HistoryEntry): string {
  if (entry.query && entry.database !== null && entry.collection !== null) {
    const target = { database: entry.database, collection: entry.collection }
    return entry.type === 'count'
      ? buildCountShellCode(target, entry.query)
      : buildFindShellCode(target, entry.query)
  }
  return entry.text ?? ''
}

/** The query fields of a query tab, from a recorded or saved query. */
export function queryToFields(query: QueryText): QueryFields {
  return {
    filter: query.filter,
    projection: query.projection,
    sort: query.sort,
    skip: query.skip > 0 ? String(query.skip) : '',
    limit: query.limit > 0 ? String(query.limit) : ''
  }
}

export function sameFields(a: QueryFields, b: QueryFields): boolean {
  return (
    a.filter === b.filter &&
    a.projection === b.projection &&
    a.sort === b.sort &&
    a.skip === b.skip &&
    a.limit === b.limit
  )
}

/**
 * Distinct queries recently run on a collection (newest first): the recent-queries menu
 * and Alt+↑ / Alt+↓ in the query fields. Only entries with a query (find, count, explain).
 */
export function recentQueries(
  entries: readonly HistoryEntry[],
  ref: { connectionId: string; database: string; collection: string } | null,
  max = 20
): HistoryEntry[] {
  const seen = new Set<string>()
  const result: HistoryEntry[] = []
  for (const entry of entries) {
    if (!entry.query) continue
    if (
      ref &&
      (entry.connectionId !== ref.connectionId ||
        entry.database !== ref.database ||
        entry.collection !== ref.collection)
    ) {
      continue
    }
    const key = JSON.stringify(queryToFields(entry.query))
    if (seen.has(key)) continue
    seen.add(key)
    result.push(entry)
    if (result.length >= max) break
  }
  return result
}

/**
 * Alt+↑ (older, +1) / Alt+↓ (newer, -1) through `queries`. `index` -1 is the text typed
 * before stepping. Returns the next index, or null when there is nothing further.
 */
export function stepIndex(index: number, direction: 1 | -1, length: number): number | null {
  const next = index + direction
  if (next < -1 || next >= length) return null
  return next
}
