import { IPC } from '@shared/ipc-contract'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import {
  MAX_PIPELINE_STAGES,
  MAX_PREVIEW_SIZE,
  type AggregateCountRequest,
  type AggregateExplainRequest,
  type AggregateRequest,
  type AggregateWriteRequest,
  type AggregationCancelRequest,
  type AggregationOptionsText,
  type AggregationRequestBase,
  type PipelineStageText,
  type StagePreviewRequest
} from '@shared/types/aggregation'
import type { AggregationService } from '../services/aggregation/aggregation-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'
import {
  MAX_OPERATION_ID_LENGTH,
  MAX_PAGE_SIZE,
  MAX_QUERY_TEXT_LENGTH,
  validateExplainVerbosity,
  validateNextGroupRequest,
  validatePageRead
} from './query'

const MAX_OPERATOR_LENGTH = 64
/** Upper bound of the typed collection name (as for names in the explorer requests). */
const MAX_CONFIRM_NAME_LENGTH = 1024

function integer(
  request: Record<string, unknown>,
  field: string,
  min: number,
  max: number
): number {
  const value = request[field]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw invalidRequest(`${field} must be an integer between ${min} and ${max}`)
  }
  return value
}

function validateStage(raw: unknown): PipelineStageText {
  const stage = plainObjectRequest(raw)
  const { operator, body } = stage
  if (
    typeof operator !== 'string' ||
    operator.length === 0 ||
    operator.length > MAX_OPERATOR_LENGTH
  ) {
    throw invalidRequest('stage operator must be a short string')
  }
  if (typeof body !== 'string' || body.length > MAX_QUERY_TEXT_LENGTH) {
    throw invalidRequest('stage body must be a string')
  }
  return { operator, body }
}

function validateOptions(raw: unknown): AggregationOptionsText {
  const options = plainObjectRequest(raw)
  const flag = (field: string): boolean => {
    const value = options[field]
    if (typeof value !== 'boolean') throw invalidRequest(`options.${field} must be a boolean`)
    return value
  }
  const text = (field: string): string => {
    const value = options[field]
    if (typeof value !== 'string' || value.length > MAX_QUERY_TEXT_LENGTH) {
      throw invalidRequest(`options.${field} must be a string`)
    }
    return value
  }
  return {
    allowDiskUse: flag('allowDiskUse'),
    collation: text('collation'),
    hint: text('hint'),
    let: text('let'),
    bypassDocumentValidation: flag('bypassDocumentValidation')
  }
}

/** Stages of a pipeline (also used by the aggregation export, features/import-export.md). */
export function validateAggregationStages(stages: unknown[]): PipelineStageText[] {
  return stages.map(validateStage)
}

export const validateAggregationOptions = (raw: unknown): AggregationOptionsText =>
  validateOptions(raw)

function validateBase(raw: unknown): AggregationRequestBase {
  const request = plainObjectRequest(raw)
  const stages = request.stages
  if (!Array.isArray(stages) || stages.length > MAX_PIPELINE_STAGES) {
    throw invalidRequest(`stages must be an array of at most ${MAX_PIPELINE_STAGES} stages`)
  }
  const base: AggregationRequestBase = {
    ...validateCollectionRef(request),
    operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH),
    stages: stages.map(validateStage)
  }
  if (request.readPreference !== undefined) {
    if (!READ_PREFERENCE_MODES.includes(request.readPreference as ReadPreferenceMode)) {
      throw invalidRequest('readPreference is not a valid mode')
    }
    base.readPreference = request.readPreference as ReadPreferenceMode
  }
  if (request.maxTimeMS !== undefined) {
    base.maxTimeMS = integer(request, 'maxTimeMS', 0, Number.MAX_SAFE_INTEGER)
  }
  if (request.options !== undefined) base.options = validateOptions(request.options)
  return base
}

export function validateAggregateRequest(raw: unknown): AggregateRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateBase(request),
    ...validatePageRead(request),
    page: integer(request, 'page', 0, Number.MAX_SAFE_INTEGER),
    pageSize: integer(request, 'pageSize', 1, MAX_PAGE_SIZE)
  }
}

export function validateStagePreviewRequest(raw: unknown): StagePreviewRequest {
  const request = plainObjectRequest(raw)
  return { ...validateBase(request), limit: integer(request, 'limit', 1, MAX_PREVIEW_SIZE) }
}

export const validateAggregateCountRequest = (raw: unknown): AggregateCountRequest =>
  validateBase(raw)

export function validateAggregateExplainRequest(raw: unknown): AggregateExplainRequest {
  const request = plainObjectRequest(raw)
  const verbosity = validateExplainVerbosity(request)
  return { ...validateBase(request), ...(verbosity ? { verbosity } : {}) }
}

export function validateAggregateWriteRequest(raw: unknown): AggregateWriteRequest {
  const request = plainObjectRequest(raw)
  const base = validateBase(request)
  const confirmName = request.confirmName
  if (confirmName === undefined) return base
  if (typeof confirmName !== 'string' || confirmName.length > MAX_CONFIRM_NAME_LENGTH) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH} characters`
    )
  }
  return { ...base, confirmName }
}

export function validateAggregationCancelRequest(raw: unknown): AggregationCancelRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function registerAggregationIpc(
  registrar: IpcRegistrar,
  aggregation: AggregationService
): void {
  registrar.handle(
    IPC.aggregation.aggregate,
    (request) => aggregation.aggregate(request),
    validateAggregateRequest
  )
  registrar.handle(
    IPC.aggregation.aggregateNext,
    (request) => aggregation.aggregateNext(request),
    validateNextGroupRequest
  )
  registrar.handle(
    IPC.aggregation.preview,
    (request) => aggregation.preview(request),
    validateStagePreviewRequest
  )
  registrar.handle(
    IPC.aggregation.count,
    (request) => aggregation.count(request),
    validateAggregateCountRequest
  )
  registrar.handle(
    IPC.aggregation.explain,
    (request) => aggregation.explain(request),
    validateAggregateExplainRequest
  )
  registrar.handle(
    IPC.aggregation.write,
    (request) => aggregation.write(request),
    validateAggregateWriteRequest
  )
  registrar.handle(
    IPC.aggregation.cancel,
    ({ operationId }) => aggregation.cancel(operationId),
    validateAggregationCancelRequest
  )
}
