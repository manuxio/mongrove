import { IPC } from '@shared/ipc-contract'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import { MAX_PIPELINE_STAGES } from '@shared/types/aggregation'
import {
  MAX_CHART_DOCUMENTS,
  MAX_CHART_FIELDS,
  MAX_CHART_FIELD_LENGTH,
  type ChartCancelRequest,
  type ChartReadRequest,
  type ChartSort,
  type ChartSource
} from '@shared/types/charts'
import type { ChartDataService } from '../services/charts/chart-data-service'
import { validateAggregationOptions, validateAggregationStages } from './aggregation'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'
import { MAX_OPERATION_ID_LENGTH, validateQueryText } from './query'

/** A dotted field path: non-empty segments, none starting with `$`, no NUL. */
export function validateFieldPath(value: unknown, name: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_CHART_FIELD_LENGTH ||
    value.includes('\0') ||
    value.split('.').some((segment) => segment.length === 0 || segment.startsWith('$'))
  ) {
    throw invalidRequest(`${name} must be a field path`)
  }
  return value
}

function validateSource(raw: unknown): ChartSource {
  const source = plainObjectRequest(raw)
  if (source.kind === 'find') return { kind: 'find', query: validateQueryText(source.query) }
  if (source.kind !== 'aggregate') throw invalidRequest('source.kind must be find or aggregate')
  const stages = source.stages
  if (!Array.isArray(stages) || stages.length > MAX_PIPELINE_STAGES) {
    throw invalidRequest(`stages must be an array of at most ${MAX_PIPELINE_STAGES} stages`)
  }
  return {
    kind: 'aggregate',
    stages: validateAggregationStages(stages),
    ...(source.options === undefined ? {} : { options: validateAggregationOptions(source.options) })
  }
}

function validateSort(raw: unknown): ChartSort {
  const sort = plainObjectRequest(raw)
  if (sort.direction !== 1 && sort.direction !== -1) {
    throw invalidRequest('sort.direction must be 1 or -1')
  }
  return { field: validateFieldPath(sort.field, 'sort.field'), direction: sort.direction }
}

export function validateChartReadRequest(raw: unknown): ChartReadRequest {
  const request = plainObjectRequest(raw)
  const limit = request.limit
  if (
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_CHART_DOCUMENTS
  ) {
    throw invalidRequest(`limit must be an integer between 1 and ${MAX_CHART_DOCUMENTS}`)
  }
  const result: ChartReadRequest = {
    ...validateCollectionRef(request),
    operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH),
    source: validateSource(request.source),
    limit
  }
  if (request.fields !== undefined) {
    const fields = request.fields
    if (!Array.isArray(fields) || fields.length > MAX_CHART_FIELDS) {
      throw invalidRequest(`fields must be an array of at most ${MAX_CHART_FIELDS} paths`)
    }
    result.fields = fields.map((field: unknown) => validateFieldPath(field, 'fields'))
  }
  if (request.sort !== undefined) result.sort = validateSort(request.sort)
  if (request.readPreference !== undefined) {
    if (!READ_PREFERENCE_MODES.includes(request.readPreference as ReadPreferenceMode)) {
      throw invalidRequest('readPreference is not a valid mode')
    }
    result.readPreference = request.readPreference as ReadPreferenceMode
  }
  if (request.maxTimeMS !== undefined) {
    const maxTimeMS = request.maxTimeMS
    if (typeof maxTimeMS !== 'number' || !Number.isSafeInteger(maxTimeMS) || maxTimeMS < 0) {
      throw invalidRequest('maxTimeMS must be a non-negative integer')
    }
    result.maxTimeMS = maxTimeMS
  }
  return result
}

export function validateChartCancelRequest(raw: unknown): ChartCancelRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function registerChartsIpc(registrar: IpcRegistrar, charts: ChartDataService): void {
  registrar.handle(IPC.charts.read, (request) => charts.read(request), validateChartReadRequest)
  registrar.handle(
    IPC.charts.cancel,
    ({ operationId }) => charts.cancel(operationId),
    validateChartCancelRequest
  )
}
