/**
 * Pure helpers of the profiler tab (features/profiler.md): the level form and the slow
 * query filters. Unit-tested.
 */
import { formatShellValue } from '@shared/query/shell-format'
import type { QueryShape } from '@shared/indexes/suggest'
import type { QueryText } from '@shared/types/query'
import {
  MAX_SLOWMS,
  MAX_SLOW_QUERIES,
  type ProfilingLevel,
  type SlowQueriesRequest,
  type SlowQuerySort
} from '@shared/types/server-status'

export interface LevelForm {
  level: ProfilingLevel
  /** As typed. */
  slowms: string
}

/** The slowms typed, or null when it is not an integer 0 to MAX_SLOWMS. */
export function parseSlowms(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value <= MAX_SLOWMS ? value : null
}

/** True when the form differs from the server's current settings. */
export function levelChanged(
  form: LevelForm,
  current: { level: ProfilingLevel; slowms: number }
): boolean {
  return form.level !== current.level || parseSlowms(form.slowms) !== current.slowms
}

export interface SlowQueryFilters {
  collection: string
  /** Minimum duration as typed (ms); empty for none. */
  minMillis: string
  /** `op` value; empty for all. */
  op: string
  sort: SlowQuerySort
  limit: number
}

export const DEFAULT_SLOW_QUERY_FILTERS: SlowQueryFilters = {
  collection: '',
  minMillis: '',
  op: '',
  sort: 'millis',
  limit: 100
}

export const SLOW_QUERY_LIMITS = [50, 100, 500, MAX_SLOW_QUERIES] as const

/** `op` values of `system.profile` offered in the filter (MongoDB names). */
export const PROFILE_OPS = ['query', 'getmore', 'insert', 'update', 'remove', 'command'] as const

/** The request for the filters (invalid minimum durations are ignored). */
export function slowQueriesRequest(
  ref: { connectionId: string; database: string },
  filters: SlowQueryFilters
): SlowQueriesRequest {
  const collection = filters.collection.trim()
  const min = parseSlowms(filters.minMillis)
  return {
    connectionId: ref.connectionId,
    database: ref.database,
    sort: filters.sort,
    limit: filters.limit,
    ...(collection === '' ? {} : { collection }),
    ...(min === null || min === 0 ? {} : { minMillis: min }),
    ...(filters.op === '' ? {} : { op: filters.op })
  }
}

/** The query of a profile entry as the query fields' text (to open it in a query tab). */
export function shapeToQueryText(shape: QueryShape): QueryText {
  return {
    filter: shape.filter ? formatShellValue(shape.filter) : '',
    projection: '',
    sort: shape.sort ? formatShellValue(shape.sort) : '',
    skip: 0,
    limit: 0
  }
}

/** "Slow operations running now" threshold from slowms (whole seconds, at least 1). */
export function runningThresholdSecs(slowms: number): number {
  return Math.max(1, Math.ceil(slowms / 1000))
}
