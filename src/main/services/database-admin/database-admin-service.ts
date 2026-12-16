import type { CreateCollectionOptions, Db, Document } from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { collectionNameError, databaseNameError } from '@shared/database-admin/names'
import {
  DATABASE_ADMIN_ERROR_CODES as CODES,
  PROTECTED_DATABASES,
  VALIDATION_ACTIONS,
  VALIDATION_LEVELS,
  type CollectionOptionsInfo,
  type CreateCollectionRequest,
  type DropCollectionRequest,
  type DropDatabaseRequest,
  type RenameCollectionRequest,
  type SetValidationRequest,
  type ValidationAction,
  type ValidationLevel,
  type ValidationRules
} from '@shared/types/database-admin'
import type { CollectionRef } from '@shared/types/explorer'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { isServerErrorCode, toQueryError } from '../query/mongo-errors'

const NAMESPACE_NOT_FOUND = 26
const NAMESPACE_EXISTS = 48

/** Read options that keep every BSON type of validators and pipelines. */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface DatabaseAdminServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

function decode(payload: EjsonPayload, what: string): unknown {
  try {
    return fromIpc(payload)
  } catch {
    throw invalidRequest(`${what} is not valid canonical Extended JSON`)
  }
}

function isDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function checkName(code: string | null): void {
  if (code !== null) throw new IpcRequestError(code, 'Invalid name')
}

function decodeValidator(payload: EjsonPayload): Document {
  const validator = decode(payload, 'validator')
  if (!isDocument(validator)) throw invalidRequest('validator must be a document')
  return validator
}

function decodePipeline(payload: EjsonPayload): Document[] {
  const pipeline = decode(payload, 'pipeline')
  if (!Array.isArray(pipeline) || !pipeline.every(isDocument)) {
    throw new IpcRequestError(CODES.pipelineNotArray, 'pipeline must be an array of documents')
  }
  return pipeline
}

const isLevel = (value: unknown): value is ValidationLevel =>
  (VALIDATION_LEVELS as readonly unknown[]).includes(value)
const isAction = (value: unknown): value is ValidationAction =>
  (VALIDATION_ACTIONS as readonly unknown[]).includes(value)

/** Turns server errors into the feature's codes; the rest as query errors. */
function toAdminError(error: unknown): unknown {
  if (isServerErrorCode(error, NAMESPACE_EXISTS)) {
    return new IpcRequestError(CODES.alreadyExists, 'Namespace already exists')
  }
  if (isServerErrorCode(error, NAMESPACE_NOT_FOUND)) {
    return new IpcRequestError(CODES.notFound, 'Namespace not found')
  }
  return toQueryError(error)
}

/**
 * Creates, renames and drops databases and collections, and edits validation rules
 * (features/database-management.md). Names are checked here whatever the UI did; drops
 * enforce the typed confirmation when the connection asks for it. Confirmations themselves
 * happen in the UI.
 */
export class DatabaseAdminService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: DatabaseAdminServiceOptions = {}
  ) {}

  /** `create` of a collection, a capped collection or a view (also creates the database). */
  async createCollection(request: CreateCollectionRequest): Promise<void> {
    checkName(databaseNameError(request.database))
    checkName(collectionNameError(request.database, request.collection))
    const options: CreateCollectionOptions = {}
    if (request.kind === 'view') {
      if (request.size !== undefined || request.max !== undefined || request.validation) {
        throw new IpcRequestError(CODES.invalidOptions, 'Views take only viewOn and pipeline')
      }
      if (request.viewOn === undefined) {
        throw new IpcRequestError(CODES.invalidOptions, 'viewOn is required for a view')
      }
      checkName(collectionNameError(request.database, request.viewOn))
      options.viewOn = request.viewOn
      options.pipeline = request.pipeline === undefined ? [] : decodePipeline(request.pipeline)
    } else {
      if (request.viewOn !== undefined || request.pipeline !== undefined) {
        throw new IpcRequestError(CODES.invalidOptions, 'viewOn and pipeline are for views only')
      }
      if (request.kind === 'capped') {
        if (request.size === undefined) {
          throw new IpcRequestError(
            CODES.invalidOptions,
            'size is required for a capped collection'
          )
        }
        options.capped = true
        options.size = request.size
        if (request.max !== undefined) options.max = request.max
      } else if (request.size !== undefined || request.max !== undefined) {
        throw new IpcRequestError(CODES.invalidOptions, 'size and max are for capped collections')
      }
      if (request.validation) {
        const validator = decodeValidator(request.validation.validator)
        if (Object.keys(validator).length > 0) options.validator = validator
        options.validationLevel = request.validation.validationLevel
        options.validationAction = request.validation.validationAction
      }
    }
    const db = this.db(request.connectionId, request.database)
    try {
      // MongoDB 7+ accepts `create` of an existing collection with the same options: check
      // first, so that *Create* never silently does nothing.
      const existing = await db
        .listCollections({ name: request.collection }, { nameOnly: true })
        .toArray()
      if (existing.length > 0) {
        throw new IpcRequestError(CODES.alreadyExists, 'Namespace already exists')
      }
      await db.createCollection(request.collection, options)
    } catch (error) {
      throw toAdminError(error)
    }
  }

  async dropDatabase(request: DropDatabaseRequest): Promise<void> {
    if (PROTECTED_DATABASES.includes(request.database)) {
      throw new IpcRequestError(CODES.protectedDatabase, 'This database cannot be dropped')
    }
    await this.checkTypedConfirmation(request.connectionId, request.confirmName, request.database)
    try {
      await this.db(request.connectionId, request.database).dropDatabase()
    } catch (error) {
      throw toAdminError(error)
    }
  }

  async dropCollection(request: DropCollectionRequest): Promise<void> {
    if (request.collection.startsWith('system.')) {
      throw new IpcRequestError(CODES.nameSystem, 'system collections cannot be dropped')
    }
    await this.checkTypedConfirmation(request.connectionId, request.confirmName, request.collection)
    try {
      await this.db(request.connectionId, request.database).dropCollection(request.collection)
    } catch (error) {
      throw toAdminError(error)
    }
  }

  /** `renameCollection` within the same database; `dropTarget` replaces an existing target. */
  async renameCollection(request: RenameCollectionRequest): Promise<void> {
    checkName(collectionNameError(request.database, request.newName))
    if (request.collection.startsWith('system.')) {
      throw new IpcRequestError(CODES.nameSystem, 'system collections cannot be renamed')
    }
    if (request.newName === request.collection) {
      throw new IpcRequestError(CODES.sameName, 'The new name is the current name')
    }
    const dropTarget = request.dropTarget === true
    if (dropTarget) {
      await this.checkTypedConfirmation(request.connectionId, request.confirmName, request.newName)
    }
    try {
      await this.db(request.connectionId, request.database).renameCollection(
        request.collection,
        request.newName,
        { dropTarget }
      )
    } catch (error) {
      throw toAdminError(error)
    }
  }

  /** Type and options of a collection from `listCollections` (validation rules, view source…). */
  async collectionOptions(ref: CollectionRef): Promise<CollectionOptionsInfo> {
    let found: Document[]
    try {
      found = await this.db(ref.connectionId, ref.database)
        .listCollections({ name: ref.collection }, { nameOnly: false, ...PRESERVE_TYPES })
        .toArray()
    } catch (error) {
      throw toAdminError(error)
    }
    const info = found[0]
    if (!info) throw new IpcRequestError(CODES.notFound, 'Collection not found')
    const listedOptions: unknown = info.options
    const options: Document = isDocument(listedOptions) ? listedOptions : {}
    const listedType: unknown = info.type
    const type = listedType === 'view' || listedType === 'timeseries' ? listedType : 'collection'
    const result: CollectionOptionsInfo = { type, capped: options.capped === true }
    const size = bsonToNumber(options.size)
    if (size !== undefined) result.size = size
    const max = bsonToNumber(options.max)
    if (max !== undefined) result.max = max
    if (type === 'view') {
      if (typeof options.viewOn === 'string') result.viewOn = options.viewOn
      result.pipeline = toIpc(Array.isArray(options.pipeline) ? options.pipeline : [])
      return result
    }
    result.validation = {
      validator: toIpc(isDocument(options.validator) ? options.validator : {}),
      // MongoDB's defaults when the collection never had rules.
      validationLevel: isLevel(options.validationLevel) ? options.validationLevel : 'strict',
      validationAction: isAction(options.validationAction) ? options.validationAction : 'error'
    }
    return result
  }

  /** `collMod` with the new rules; an empty validator removes the rules. */
  async setValidation(request: SetValidationRequest): Promise<void> {
    const rules: ValidationRules = request
    const validator = decodeValidator(rules.validator)
    try {
      await this.db(request.connectionId, request.database).command({
        collMod: request.collection,
        validator,
        validationLevel: rules.validationLevel,
        validationAction: rules.validationAction
      })
    } catch (error) {
      throw toAdminError(error)
    }
  }

  private async checkTypedConfirmation(
    connectionId: string,
    typed: string | undefined,
    expected: string
  ): Promise<void> {
    const required = this.options.typedConfirmationRequired
      ? await this.options.typedConfirmationRequired(connectionId)
      : this.provider.getConfig(connectionId).appearance.typedConfirmation
    if (required && typed !== expected) {
      throw new IpcRequestError(CODES.confirmationRequired, 'The name must be typed to confirm')
    }
  }

  private db(connectionId: string, database: string): Db {
    return this.provider.getClient(connectionId).db(database)
  }
}
