import { IPC } from '@shared/ipc-contract'
import {
  BULK_KINDS,
  MAX_BULK_SAMPLES,
  type BulkCancelRequest,
  type BulkDeleteRequest,
  type BulkKind,
  type BulkPreviewRequest,
  type BulkUpdateRequest
} from '@shared/types/bulk'
import type { BulkService } from '../services/bulk/bulk-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'
import { MAX_OPERATION_ID_LENGTH, MAX_QUERY_TEXT_LENGTH } from './query'

/** Upper bound of the typed collection name (as for names in the explorer requests). */
const MAX_CONFIRM_NAME_LENGTH = 1024

function text(request: Record<string, unknown>, field: string): string {
  const value = request[field]
  if (typeof value !== 'string' || value.length > MAX_QUERY_TEXT_LENGTH) {
    throw invalidRequest(`${field} must be a string`)
  }
  return value
}

function optionalInteger(
  request: Record<string, unknown>,
  field: string,
  min: number,
  max: number
): number | undefined {
  const value = request[field]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw invalidRequest(`${field} must be an integer between ${min} and ${max}`)
  }
  return value
}

function confirmName(request: Record<string, unknown>): { confirmName?: string } {
  const value = request.confirmName
  if (value === undefined) return {}
  if (typeof value !== 'string' || value.length > MAX_CONFIRM_NAME_LENGTH) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH} characters`
    )
  }
  return { confirmName: value }
}

function base(request: Record<string, unknown>): ReturnType<typeof validateCollectionRef> & {
  operationId: string
} {
  return {
    ...validateCollectionRef(request),
    operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH)
  }
}

export function validateBulkPreviewRequest(raw: unknown): BulkPreviewRequest {
  const request = plainObjectRequest(raw)
  const kind = request.kind
  if (!BULK_KINDS.includes(kind as BulkKind)) throw invalidRequest('kind is not valid')
  const sampleSize = optionalInteger(request, 'sampleSize', 1, MAX_BULK_SAMPLES)
  const maxTimeMS = optionalInteger(request, 'maxTimeMS', 0, Number.MAX_SAFE_INTEGER)
  return {
    ...base(request),
    kind: kind as BulkKind,
    filter: text(request, 'filter'),
    ...(kind === 'update' ? { update: text(request, 'update') } : {}),
    ...(sampleSize === undefined ? {} : { sampleSize }),
    ...(maxTimeMS === undefined ? {} : { maxTimeMS })
  }
}

export function validateBulkUpdateRequest(raw: unknown): BulkUpdateRequest {
  const request = plainObjectRequest(raw)
  return {
    ...base(request),
    filter: text(request, 'filter'),
    update: text(request, 'update'),
    ...confirmName(request)
  }
}

export function validateBulkDeleteRequest(raw: unknown): BulkDeleteRequest {
  const request = plainObjectRequest(raw)
  return { ...base(request), filter: text(request, 'filter'), ...confirmName(request) }
}

export function validateBulkCancelRequest(raw: unknown): BulkCancelRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function registerBulkIpc(registrar: IpcRegistrar, bulk: BulkService): void {
  registrar.handle(IPC.bulk.preview, (request) => bulk.preview(request), validateBulkPreviewRequest)
  registrar.handle(IPC.bulk.update, (request) => bulk.update(request), validateBulkUpdateRequest)
  registrar.handle(IPC.bulk.delete, (request) => bulk.delete(request), validateBulkDeleteRequest)
  registrar.handle(
    IPC.bulk.cancel,
    ({ operationId }) => bulk.cancel(operationId),
    validateBulkCancelRequest
  )
}
