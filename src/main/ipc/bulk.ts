import { IPC } from '@shared/ipc-contract'
import {
  BULK_KINDS,
  BULK_SAMPLE_ORDERS,
  MAX_BULK_BATCH_SIZE,
  MAX_BULK_SAMPLES,
  MIN_BULK_BATCH_SIZE,
  type BulkBackupRequest,
  type BulkCancelRequest,
  type BulkCountRequest,
  type BulkDeleteRequest,
  type BulkKind,
  type BulkPreviewRequest,
  type BulkProgressRequest,
  type BulkSampleOrder,
  type BulkUpdateRequest
} from '@shared/types/bulk'
import type { BulkService } from '../services/bulk/bulk-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'
import { MAX_OPERATION_ID_LENGTH, MAX_QUERY_TEXT_LENGTH } from './query'

/** Upper bound of the typed collection name (as for names in the explorer requests). */
const MAX_CONFIRM_NAME_LENGTH = 1024
/** Upper bound of the backup path (desktop) and of the download name (server mode). */
const MAX_BACKUP_PATH_LENGTH = 4096
const MAX_BACKUP_FILE_NAME_LENGTH = 255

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

function batchSize(request: Record<string, unknown>): { batchSize?: number } {
  const value = optionalInteger(request, 'batchSize', MIN_BULK_BATCH_SIZE, MAX_BULK_BATCH_SIZE)
  return value === undefined ? {} : { batchSize: value }
}

function maxTimeMS(request: Record<string, unknown>): { maxTimeMS?: number } {
  const value = optionalInteger(request, 'maxTimeMS', 0, Number.MAX_SAFE_INTEGER)
  return value === undefined ? {} : { maxTimeMS: value }
}

function sampleOrder(request: Record<string, unknown>): { sampleOrder?: BulkSampleOrder } {
  const value = request.sampleOrder
  if (value === undefined) return {}
  if (!BULK_SAMPLE_ORDERS.includes(value as BulkSampleOrder)) {
    throw invalidRequest('sampleOrder is not valid')
  }
  return { sampleOrder: value as BulkSampleOrder }
}

function optionalString(
  request: Record<string, unknown>,
  field: 'path' | 'fileName',
  max: number,
  check: (value: string) => boolean = () => true
): Record<string, string> {
  const value = request[field]
  if (value === undefined) return {}
  if (typeof value !== 'string' || value === '' || value.length > max || !check(value)) {
    throw invalidRequest(`${field} is not valid`)
  }
  return { [field]: value }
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
  return {
    ...base(request),
    kind: kind as BulkKind,
    filter: text(request, 'filter'),
    ...(kind === 'update' ? { update: text(request, 'update') } : {}),
    ...(sampleSize === undefined ? {} : { sampleSize }),
    ...maxTimeMS(request),
    ...sampleOrder(request)
  }
}

export function validateBulkUpdateRequest(raw: unknown): BulkUpdateRequest {
  const request = plainObjectRequest(raw)
  return {
    ...base(request),
    filter: text(request, 'filter'),
    update: text(request, 'update'),
    ...confirmName(request),
    ...batchSize(request)
  }
}

export function validateBulkDeleteRequest(raw: unknown): BulkDeleteRequest {
  const request = plainObjectRequest(raw)
  return {
    ...base(request),
    filter: text(request, 'filter'),
    ...confirmName(request),
    ...batchSize(request)
  }
}

export function validateBulkCountRequest(raw: unknown): BulkCountRequest {
  const request = plainObjectRequest(raw)
  return { ...base(request), filter: text(request, 'filter'), ...maxTimeMS(request) }
}

export function validateBulkProgressRequest(raw: unknown): BulkProgressRequest {
  const request = plainObjectRequest(raw)
  return { operationId: requireName(request, 'operationId', MAX_OPERATION_ID_LENGTH) }
}

export function validateBulkBackupRequest(raw: unknown): BulkBackupRequest {
  const request = plainObjectRequest(raw)
  return {
    ...base(request),
    filter: text(request, 'filter'),
    ...optionalString(request, 'path', MAX_BACKUP_PATH_LENGTH),
    ...optionalString(
      request,
      'fileName',
      MAX_BACKUP_FILE_NAME_LENGTH,
      (value) => !/[\\/]/.test(value)
    )
  }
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
  registrar.handle(IPC.bulk.count, (request) => bulk.count(request), validateBulkCountRequest)
  registrar.handle(
    IPC.bulk.progress,
    ({ operationId }) => Promise.resolve(bulk.progress(operationId)),
    validateBulkProgressRequest
  )
  registrar.handle(IPC.bulk.backup, (request) => bulk.backup(request), validateBulkBackupRequest)
}
