import { IPC } from '@shared/ipc-contract'
import { SCHEMA_SAMPLE_MAX_SIZE, type SchemaSampleRequest } from '@shared/types/schema-sample'
import type { SchemaService } from '../services/schema/schema-service'
import { invalidRequest } from './errors'
import { validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'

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

export function registerSchemaIpc(registrar: IpcRegistrar, schema: SchemaService): void {
  registrar.handle(
    IPC.schema.sample,
    (request) => schema.sample(request),
    validateSchemaSampleRequest
  )
}
