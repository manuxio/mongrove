import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  NEW_COLLECTION_KINDS,
  VALIDATION_ACTIONS,
  VALIDATION_LEVELS,
  type CreateCollectionRequest,
  type DropCollectionRequest,
  type DropDatabaseRequest,
  type NewCollectionKind,
  type RenameCollectionRequest,
  type SetValidationRequest,
  type ValidationAction,
  type ValidationLevel,
  type ValidationRules
} from '@shared/types/database-admin'
import type { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef, validateDatabaseRef } from './explorer'
import { plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

const MAX_CONFIRM_NAME_LENGTH = 1024
/** Upper bound of pipeline stages (a view's pipeline is short in practice). */
export const MAX_PIPELINE_STAGES = 1000
/** Capped size and max: positive safe integers (MongoDB caps them lower itself). */
const MAX_CAPPED_NUMBER = Number.MAX_SAFE_INTEGER

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function optionalConfirmName(request: Record<string, unknown>): { confirmName?: string } {
  const { confirmName } = request
  if (confirmName === undefined) return {}
  if (typeof confirmName !== 'string' || confirmName.length > MAX_CONFIRM_NAME_LENGTH) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_CONFIRM_NAME_LENGTH} characters`
    )
  }
  return { confirmName }
}

function positiveInteger(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_CAPPED_NUMBER
  ) {
    throw invalidRequest(`${field} must be a positive integer`)
  }
  return value
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw invalidRequest(`${field} must be one of ${allowed.join(', ')}`)
  }
  return value as T
}

function validateRules(value: unknown, field: string): ValidationRules {
  if (!isPlainObject(value)) throw invalidRequest(`${field} must be an object`)
  if (!isPlainObject(value.validator)) {
    throw invalidRequest(`${field}.validator must be a document`)
  }
  return {
    validator: value.validator as EjsonPayload,
    validationLevel: oneOf<ValidationLevel>(
      value.validationLevel,
      VALIDATION_LEVELS,
      `${field}.validationLevel`
    ),
    validationAction: oneOf<ValidationAction>(
      value.validationAction,
      VALIDATION_ACTIONS,
      `${field}.validationAction`
    )
  }
}

/**
 * Shape only: names follow the MongoDB rules (checked by the service, with their own error
 * codes), options are checked against the kind by the service too.
 */
export function validateCreateCollectionRequest(raw: unknown): CreateCollectionRequest {
  const request = plainObjectRequest(raw)
  const result: CreateCollectionRequest = {
    ...validateCollectionRef(request),
    kind: oneOf<NewCollectionKind>(request.kind, NEW_COLLECTION_KINDS, 'kind')
  }
  if (request.size !== undefined) result.size = positiveInteger(request.size, 'size')
  if (request.max !== undefined) result.max = positiveInteger(request.max, 'max')
  if (request.viewOn !== undefined) result.viewOn = requireName(request, 'viewOn')
  if (request.pipeline !== undefined) {
    const { pipeline } = request
    if (!Array.isArray(pipeline) || pipeline.length > MAX_PIPELINE_STAGES) {
      throw invalidRequest(`pipeline must be an array of at most ${MAX_PIPELINE_STAGES} stages`)
    }
    if (!pipeline.every(isPlainObject)) throw invalidRequest('pipeline stages must be documents')
    result.pipeline = pipeline as EjsonPayload
  }
  if (request.validation !== undefined) {
    result.validation = validateRules(request.validation, 'validation')
  }
  return result
}

export function validateDropDatabaseRequest(raw: unknown): DropDatabaseRequest {
  const request = plainObjectRequest(raw)
  return { ...validateDatabaseRef(request), ...optionalConfirmName(request) }
}

export function validateDropCollectionRequest(raw: unknown): DropCollectionRequest {
  const request = plainObjectRequest(raw)
  return { ...validateCollectionRef(request), ...optionalConfirmName(request) }
}

export function validateRenameCollectionRequest(raw: unknown): RenameCollectionRequest {
  const request = plainObjectRequest(raw)
  if (request.dropTarget !== undefined && typeof request.dropTarget !== 'boolean') {
    throw invalidRequest('dropTarget must be a boolean')
  }
  return {
    ...validateCollectionRef(request),
    newName: requireName(request, 'newName'),
    ...(request.dropTarget === undefined ? {} : { dropTarget: request.dropTarget }),
    ...optionalConfirmName(request)
  }
}

export function validateSetValidationRequest(raw: unknown): SetValidationRequest {
  const request = plainObjectRequest(raw)
  return { ...validateCollectionRef(request), ...validateRules(request, 'request') }
}

/**
 * Registers the databaseAdmin channels. `service` is one service (desktop) or a function
 * giving the service of the caller (server mode: one per user, write access checked by
 * policy before the handler runs).
 */
export function registerDatabaseAdminIpc(
  registrar: IpcRegistrar,
  service: DatabaseAdminService | ((event: InvokeEventLike) => DatabaseAdminService)
): void {
  const of = (event: InvokeEventLike): DatabaseAdminService =>
    typeof service === 'function' ? service(event) : service
  registrar.handle(
    IPC.databaseAdmin.createCollection,
    (request, event) => of(event).createCollection(request),
    validateCreateCollectionRequest
  )
  registrar.handle(
    IPC.databaseAdmin.dropDatabase,
    (request, event) => of(event).dropDatabase(request),
    validateDropDatabaseRequest
  )
  registrar.handle(
    IPC.databaseAdmin.dropCollection,
    (request, event) => of(event).dropCollection(request),
    validateDropCollectionRequest
  )
  registrar.handle(
    IPC.databaseAdmin.renameCollection,
    (request, event) => of(event).renameCollection(request),
    validateRenameCollectionRequest
  )
  registrar.handle(
    IPC.databaseAdmin.collectionOptions,
    (ref, event) => of(event).collectionOptions(ref),
    validateCollectionRef
  )
  registrar.handle(
    IPC.databaseAdmin.setValidation,
    (request, event) => of(event).setValidation(request),
    validateSetValidationRequest
  )
}
