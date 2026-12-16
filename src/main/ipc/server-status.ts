import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  MAX_SLOW_QUERIES,
  MAX_SLOWMS,
  SLOW_QUERY_SORTS,
  type CurrentOpRequest,
  type KillOpRequest,
  type SetProfilingLevelRequest,
  type SlowQueriesRequest,
  type SlowQuerySort
} from '@shared/types/server-status'
import type { ProfilerService } from '../services/server-status/profiler-service'
import type { ServerStatusService } from '../services/server-status/server-status-service'
import { invalidRequest } from './errors'
import { requireName, validateConnectionIdRequest, validateDatabaseRef } from './explorer'
import { plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

const MAX_TEXT = 1024

function optionalText(request: Record<string, unknown>, field: string): string | undefined {
  if (request[field] === undefined) return undefined
  return requireName(request, field, MAX_TEXT)
}

function integerIn(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw invalidRequest(`${field} must be an integer ${min} to ${max}`)
  }
  return value
}

function optionalConfirmName(request: Record<string, unknown>): { confirmName?: string } {
  const { confirmName } = request
  if (confirmName === undefined) return {}
  if (typeof confirmName !== 'string' || confirmName.length > MAX_TEXT) {
    throw invalidRequest(`confirmName must be a string of at most ${MAX_TEXT} characters`)
  }
  return { confirmName }
}

/** A canonical EJSON op id: a JSON string, number or `{ $numberInt | $numberLong | … }`. */
function opidPayload(value: unknown): EjsonPayload {
  if (typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT) {
    return value as EjsonPayload
  }
  if (typeof value === 'number' && Number.isInteger(value)) return value as EjsonPayload
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value)
    const key = keys[0]
    if (
      keys.length === 1 &&
      (key === '$numberInt' || key === '$numberLong' || key === '$numberDouble') &&
      typeof (value as Record<string, unknown>)[key] === 'string'
    ) {
      return value as EjsonPayload
    }
  }
  throw invalidRequest('opid must be a string or an integer in canonical Extended JSON')
}

export function validateCurrentOpRequest(raw: unknown): CurrentOpRequest {
  const request = plainObjectRequest(raw)
  if (typeof request.includeIdle !== 'boolean') {
    throw invalidRequest('includeIdle must be a boolean')
  }
  return { connectionId: requireName(request, 'connectionId'), includeIdle: request.includeIdle }
}

export function validateKillOpRequest(raw: unknown): KillOpRequest {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    opid: opidPayload(request.opid),
    ...optionalConfirmName(request)
  }
}

export function validateSetProfilingLevelRequest(raw: unknown): SetProfilingLevelRequest {
  const request = plainObjectRequest(raw)
  const level = request.level
  if (level !== 0 && level !== 1 && level !== 2) throw invalidRequest('level must be 0, 1 or 2')
  return {
    ...validateDatabaseRef(request),
    level,
    slowms: integerIn(request.slowms, 'slowms', 0, MAX_SLOWMS),
    ...optionalConfirmName(request)
  }
}

export function validateSlowQueriesRequest(raw: unknown): SlowQueriesRequest {
  const request = plainObjectRequest(raw)
  const sort = request.sort
  if (typeof sort !== 'string' || !(SLOW_QUERY_SORTS as readonly string[]).includes(sort)) {
    throw invalidRequest(`sort must be one of ${SLOW_QUERY_SORTS.join(', ')}`)
  }
  const result: SlowQueriesRequest = {
    ...validateDatabaseRef(request),
    sort: sort as SlowQuerySort,
    limit: integerIn(request.limit, 'limit', 1, MAX_SLOW_QUERIES)
  }
  const collection = optionalText(request, 'collection')
  if (collection !== undefined) result.collection = collection
  const op = optionalText(request, 'op')
  if (op !== undefined) result.op = op
  if (request.minMillis !== undefined) {
    result.minMillis = integerIn(request.minMillis, 'minMillis', 0, MAX_SLOWMS)
  }
  return result
}

export interface ServerStatusIpcServices {
  serverStatus: ServerStatusService
  profiler: ProfilerService
}

/**
 * Registers the server status and profiler channels. `servicesFor` gives the services of a
 * request: fixed ones in the desktop app, the user's own in server mode.
 */
export function registerServerStatusIpc(
  registrar: IpcRegistrar,
  servicesFor: ServerStatusIpcServices | ((event: InvokeEventLike) => ServerStatusIpcServices)
): void {
  const of = (event: InvokeEventLike): ServerStatusIpcServices =>
    typeof servicesFor === 'function' ? servicesFor(event) : servicesFor
  registrar.handle(
    IPC.serverStatus.overview,
    ({ connectionId }, event) => of(event).serverStatus.overview(connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.serverStatus.raw,
    ({ connectionId }, event) => of(event).serverStatus.raw(connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.serverStatus.currentOp,
    (request, event) => of(event).serverStatus.currentOp(request),
    validateCurrentOpRequest
  )
  registrar.handle(
    IPC.serverStatus.killOp,
    (request, event) => of(event).serverStatus.killOp(request),
    validateKillOpRequest
  )
  registrar.handle(
    IPC.profiler.status,
    (ref, event) => of(event).profiler.status(ref),
    validateDatabaseRef
  )
  registrar.handle(
    IPC.profiler.setLevel,
    (request, event) => of(event).profiler.setLevel(request),
    validateSetProfilingLevelRequest
  )
  registrar.handle(
    IPC.profiler.slowQueries,
    (request, event) => of(event).profiler.slowQueries(request),
    validateSlowQueriesRequest
  )
}
