import { IPC } from '@shared/ipc-contract'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import { SCHEMA_SAMPLE_MAX_SIZE, type SchemaSampleRequest } from '@shared/types/schema-sample'
import {
  SCHEMA_ANALYSIS_MAX_FILTER_LENGTH,
  SCHEMA_ANALYSIS_MAX_SIZE,
  SCHEMA_ANALYSIS_MIN_SIZE,
  type SchemaAnalysisRequest,
  type SchemaOperationRequest
} from '@shared/types/schema-analysis'
import type { SchemaAnalysisService } from '../services/schema/schema-analysis-service'
import type { SchemaService } from '../services/schema/schema-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'
import { MAX_OPERATION_ID_LENGTH } from './query'

export function validateSchemaSampleRequest(raw: unknown): SchemaSampleRequest {
  const request: SchemaSampleRequest = validateCollectionRef(raw)
  const size = plainObjectRequest(raw)['sampleSize']
  if (size !== undefined) {
    if (
      typeof size !== 'number' ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > SCHEMA_SAMPLE_MAX_SIZE
    ) {
      throw invalidRequest(`sampleSize must be an integer from 1 to ${SCHEMA_SAMPLE_MAX_SIZE}`)
    }
    request.sampleSize = size
  }
  return request
}

export function validateSchemaAnalysisRequest(raw: unknown): SchemaAnalysisRequest {
  const request = plainObjectRequest(raw)
  const size = request.sampleSize
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < SCHEMA_ANALYSIS_MIN_SIZE ||
    size > SCHEMA_ANALYSIS_MAX_SIZE
  ) {
    throw invalidRequest(
      `sampleSize must be an integer from ${SCHEMA_ANALYSIS_MIN_SIZE} to ${SCHEMA_ANALYSIS_MAX_SIZE}`
    )
  }
  const result: SchemaAnalysisRequest = {
    ...validateCollectionRef(request),
    operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH),
    sampleSize: size
  }
  if (request.filter !== undefined) {
    if (
      typeof request.filter !== 'string' ||
      request.filter.length > SCHEMA_ANALYSIS_MAX_FILTER_LENGTH
    ) {
      throw invalidRequest('filter must be a string')
    }
    result.filter = request.filter
  }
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

export function validateSchemaOperationRequest(raw: unknown): SchemaOperationRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function registerSchemaIpc(
  registrar: IpcRegistrar,
  schema: SchemaService,
  analysis?: SchemaAnalysisService
): void {
  registrar.handle(
    IPC.schema.sample,
    (request) => schema.sample(request),
    validateSchemaSampleRequest
  )
  if (!analysis) return
  registrar.handle(
    IPC.schema.analyze,
    (request) => analysis.analyze(request),
    validateSchemaAnalysisRequest
  )
  registrar.handle(
    IPC.schema.analysisProgress,
    ({ operationId }) => Promise.resolve(analysis.progress(operationId)),
    validateSchemaOperationRequest
  )
  registrar.handle(
    IPC.schema.cancelAnalysis,
    ({ operationId }) => analysis.cancel(operationId),
    validateSchemaOperationRequest
  )
}
