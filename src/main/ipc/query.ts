import { IPC } from '@shared/ipc-contract'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import { EXPLAIN_VERBOSITIES, type ExplainVerbosity } from '@shared/types/explain'
import type {
  CancelRequest,
  CountRequest,
  ExplainRequest,
  FindRequest,
  QueryOptions,
  QueryText
} from '@shared/types/query'
import type { QueryService } from '../services/query/query-service'
import { invalidRequest } from './errors'
import { validateCollectionRef, requireName } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'

export const MAX_PAGE_SIZE = 1000
export const MAX_OPERATION_ID_LENGTH = 100
/** Upper bound for a query field's text, against oversized payloads. */
export const MAX_QUERY_TEXT_LENGTH = 1_000_000

function nonNegativeInteger(request: Record<string, unknown>, field: string): number {
  const value = request[field]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalidRequest(`${field} must be a non-negative integer`)
  }
  return value
}

function queryTextField(request: Record<string, unknown>, field: string): string {
  const value = request[field]
  if (typeof value !== 'string' || value.length > MAX_QUERY_TEXT_LENGTH) {
    throw invalidRequest(`query.${field} must be a string`)
  }
  return value
}

export function validateQueryText(raw: unknown): QueryText {
  const query = plainObjectRequest(raw)
  return {
    filter: queryTextField(query, 'filter'),
    projection: queryTextField(query, 'projection'),
    sort: queryTextField(query, 'sort'),
    skip: nonNegativeInteger(query, 'skip'),
    limit: nonNegativeInteger(query, 'limit')
  }
}

function validateQueryOptions(request: Record<string, unknown>): QueryOptions {
  const options: QueryOptions = {
    operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH)
  }
  if (request.readPreference !== undefined) {
    if (!READ_PREFERENCE_MODES.includes(request.readPreference as ReadPreferenceMode)) {
      throw invalidRequest('readPreference is not a valid mode')
    }
    options.readPreference = request.readPreference as ReadPreferenceMode
  }
  if (request.maxTimeMS !== undefined) {
    options.maxTimeMS = nonNegativeInteger(request, 'maxTimeMS')
  }
  return options
}

/** Shared by count and explain: collection, options and query. */
function validateQueryRequest(raw: unknown): CountRequest & ExplainRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateCollectionRef(request),
    ...validateQueryOptions(request),
    query: validateQueryText(request.query)
  }
}

export function validateFindRequest(raw: unknown): FindRequest {
  const request = plainObjectRequest(raw)
  const pageSize = nonNegativeInteger(request, 'pageSize')
  if (pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw invalidRequest(`pageSize must be between 1 and ${MAX_PAGE_SIZE}`)
  }
  return {
    ...validateQueryRequest(request),
    page: nonNegativeInteger(request, 'page'),
    pageSize
  }
}

export const validateCountRequest = (raw: unknown): CountRequest => validateQueryRequest(raw)
/** Optional explain verbosity: undefined (the default, executionStats) or a known value. */
export function validateExplainVerbosity(
  request: Record<string, unknown>
): ExplainVerbosity | undefined {
  const value = request.verbosity
  if (value === undefined) return undefined
  const verbosity = EXPLAIN_VERBOSITIES.find((candidate) => candidate === value)
  if (verbosity === undefined) throw invalidRequest('verbosity is not a valid explain verbosity')
  return verbosity
}

export function validateExplainRequest(raw: unknown): ExplainRequest {
  const request = plainObjectRequest(raw)
  const verbosity = validateExplainVerbosity(request)
  return { ...validateQueryRequest(request), ...(verbosity ? { verbosity } : {}) }
}

export function validateCancelRequest(raw: unknown): CancelRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function registerQueryIpc(registrar: IpcRegistrar, queries: QueryService): void {
  registrar.handle(IPC.query.find, (request) => queries.find(request), validateFindRequest)
  registrar.handle(IPC.query.count, (request) => queries.count(request), validateCountRequest)
  registrar.handle(IPC.query.explain, (request) => queries.explain(request), validateExplainRequest)
  registrar.handle(
    IPC.query.cancel,
    ({ operationId }) => queries.cancel(operationId),
    validateCancelRequest
  )
}
