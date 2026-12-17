import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  MAX_EXPIRE_AFTER_SECONDS,
  MAX_INDEX_LANGUAGE_LENGTH,
  MAX_INDEX_NAME_LENGTH,
  MAX_INDEXES_PER_BUILD,
  type CancelIndexBuildRequest,
  type CreateIndexOptions,
  type CreateIndexRequest,
  type DropIndexRequest,
  type SetIndexHiddenRequest
} from '@shared/types/indexes'
import type { IndexService } from '../services/indexes/index-service'
import { invalidRequest } from './errors'
import { requireName, validateCollectionRef } from './explorer'
import { plainObjectRequest, type IpcRegistrar } from './handler'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** A canonical EJSON document payload: a plain JSON object (decoded by the service). */
function documentPayload(value: unknown, field: string): EjsonPayload {
  if (!isPlainObject(value)) throw invalidRequest(`${field} must be a document`)
  return value as EjsonPayload
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw invalidRequest(`${field} must be a boolean`)
  return value
}

function validateCreateOptions(raw: unknown): CreateIndexOptions {
  if (raw === undefined) return {}
  if (!isPlainObject(raw)) throw invalidRequest('options must be an object')
  const options: CreateIndexOptions = {}
  if (raw.name !== undefined) options.name = requireName(raw, 'name', MAX_INDEX_NAME_LENGTH)
  for (const field of ['unique', 'sparse', 'hidden'] as const) {
    const value = optionalBoolean(raw[field], field)
    if (value !== undefined) options[field] = value
  }
  const ttl = raw.expireAfterSeconds
  if (ttl !== undefined) {
    if (
      typeof ttl !== 'number' ||
      !Number.isInteger(ttl) ||
      ttl < 0 ||
      ttl > MAX_EXPIRE_AFTER_SECONDS
    ) {
      throw invalidRequest(`expireAfterSeconds must be an integer 0 to ${MAX_EXPIRE_AFTER_SECONDS}`)
    }
    options.expireAfterSeconds = ttl
  }
  if (raw.partialFilterExpression !== undefined) {
    options.partialFilterExpression = documentPayload(
      raw.partialFilterExpression,
      'partialFilterExpression'
    )
  }
  for (const field of ['collation', 'weights', 'wildcardProjection'] as const) {
    if (raw[field] !== undefined) options[field] = documentPayload(raw[field], field)
  }
  const language = raw.defaultLanguage
  if (language !== undefined) {
    if (
      typeof language !== 'string' ||
      language.trim() === '' ||
      language.length > MAX_INDEX_LANGUAGE_LENGTH
    ) {
      throw invalidRequest(
        `defaultLanguage must be a non-empty string of at most ${MAX_INDEX_LANGUAGE_LENGTH} characters`
      )
    }
    options.defaultLanguage = language
  }
  return options
}

export function validateCreateIndexRequest(raw: unknown): CreateIndexRequest {
  const request = plainObjectRequest(raw)
  return {
    ...validateCollectionRef(request),
    keys: documentPayload(request.keys, 'keys'),
    options: validateCreateOptions(request.options)
  }
}

function optionalConfirmName(request: Record<string, unknown>): { confirmName?: string } {
  const { confirmName } = request
  if (confirmName === undefined) return {}
  if (typeof confirmName !== 'string' || confirmName.length > MAX_INDEX_NAME_LENGTH) {
    throw invalidRequest(
      `confirmName must be a string of at most ${MAX_INDEX_NAME_LENGTH} characters`
    )
  }
  return { confirmName }
}

export function validateDropIndexRequest(raw: unknown): DropIndexRequest {
  const request = plainObjectRequest(raw)
  const { confirmName } = optionalConfirmName(request)
  return {
    ...validateCollectionRef(request),
    name: requireName(request, 'name', MAX_INDEX_NAME_LENGTH),
    ...(confirmName === undefined ? {} : { confirmName })
  }
}

export function validateCancelIndexBuildRequest(raw: unknown): CancelIndexBuildRequest {
  const request = plainObjectRequest(raw)
  const names = request.indexes
  if (!Array.isArray(names) || names.length === 0 || names.length > MAX_INDEXES_PER_BUILD) {
    throw invalidRequest(`indexes must list 1 to ${MAX_INDEXES_PER_BUILD} index names`)
  }
  const indexes = names.map((name: unknown, i) =>
    requireName({ [`indexes[${i}]`]: name }, `indexes[${i}]`, MAX_INDEX_NAME_LENGTH)
  )
  return {
    ...validateCollectionRef(request),
    indexes,
    ...optionalConfirmName(request)
  }
}

export function validateSetIndexHiddenRequest(raw: unknown): SetIndexHiddenRequest {
  const request = plainObjectRequest(raw)
  if (typeof request.hidden !== 'boolean') throw invalidRequest('hidden must be a boolean')
  return {
    ...validateCollectionRef(request),
    name: requireName(request, 'name', MAX_INDEX_NAME_LENGTH),
    hidden: request.hidden
  }
}

export function registerIndexesIpc(registrar: IpcRegistrar, indexes: IndexService): void {
  registrar.handle(IPC.indexes.list, (ref) => indexes.list(ref), validateCollectionRef)
  registrar.handle(
    IPC.indexes.create,
    (request) => indexes.create(request),
    validateCreateIndexRequest
  )
  registrar.handle(IPC.indexes.drop, (request) => indexes.drop(request), validateDropIndexRequest)
  registrar.handle(
    IPC.indexes.setHidden,
    (request) => indexes.setHidden(request),
    validateSetIndexHiddenRequest
  )
  registrar.handle(
    IPC.indexes.cancelBuild,
    (request) => indexes.cancelBuild(request),
    validateCancelIndexBuildRequest
  )
}
