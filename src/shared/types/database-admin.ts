/**
 * Database and collection management (features/database-management.md): create, rename and
 * drop databases and collections, capped collections, views and validation rules.
 * Pipelines and validators are canonical EJSON payloads; never plain JS values.
 */
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef } from './explorer'

export const VALIDATION_LEVELS = ['off', 'strict', 'moderate'] as const
export type ValidationLevel = (typeof VALIDATION_LEVELS)[number]

export const VALIDATION_ACTIONS = ['error', 'warn'] as const
export type ValidationAction = (typeof VALIDATION_ACTIONS)[number]

export const NEW_COLLECTION_KINDS = ['collection', 'capped', 'view'] as const
export type NewCollectionKind = (typeof NEW_COLLECTION_KINDS)[number]

/** Validation rules of a collection (`validator`, `validationLevel`, `validationAction`). */
export interface ValidationRules {
  /** Canonical EJSON document; `{}` means no rules. */
  validator: EjsonPayload
  validationLevel: ValidationLevel
  validationAction: ValidationAction
}

/**
 * Creates a collection or a view. Also creates a database: MongoDB creates a database with
 * its first collection, so *Create database* sends the new database and its first collection.
 */
export interface CreateCollectionRequest extends CollectionRef {
  kind: NewCollectionKind
  /** Capped only: maximum size in bytes (required, at least 1). */
  size?: number
  /** Capped only: maximum number of documents (optional). */
  max?: number
  /** View only: the source collection or view (same database). */
  viewOn?: string
  /** View only: canonical EJSON array of pipeline stages (may be empty). */
  pipeline?: EjsonPayload
  /** Collection and capped only: validation rules; omitted means none. */
  validation?: ValidationRules
}

/** Drops a database and all its collections. */
export interface DropDatabaseRequest {
  connectionId: string
  database: string
  /** The database name as typed; required (and equal) on connections with typed confirmation. */
  confirmName?: string
}

/** Drops a collection or a view. */
export interface DropCollectionRequest extends CollectionRef {
  /** The collection name as typed; required (and equal) on connections with typed confirmation. */
  confirmName?: string
}

/** Renames a collection inside its database (`renameCollection`). */
export interface RenameCollectionRequest extends CollectionRef {
  newName: string
  /** Drops an existing collection named `newName` first. */
  dropTarget?: boolean
  /**
   * With `dropTarget` on connections with typed confirmation: the target name as typed
   * (the collection that will be dropped).
   */
  confirmName?: string
}

/** Options of an existing collection, from `listCollections`. */
export interface CollectionOptionsInfo {
  type: 'collection' | 'view' | 'timeseries'
  capped: boolean
  size?: number
  max?: number
  viewOn?: string
  /** Canonical EJSON array, views only. */
  pipeline?: EjsonPayload
  /** Current rules; `validator` is `{}` when the collection has none. Absent for views. */
  validation?: ValidationRules
}

/** Changes the validation rules of an existing collection (`collMod`). */
export interface SetValidationRequest extends CollectionRef, ValidationRules {}

/** Error codes (keys of the `databaseAdmin` namespace) sent by the databaseAdmin channels. */
export const DATABASE_ADMIN_ERROR_CODES = {
  nameEmpty: 'databaseAdmin:errors.nameEmpty',
  nameInvalidChars: 'databaseAdmin:errors.nameInvalidChars',
  nameTooLong: 'databaseAdmin:errors.nameTooLong',
  nameSystem: 'databaseAdmin:errors.nameSystem',
  /** `admin`, `config` and `local` cannot be dropped from Mongrove. */
  protectedDatabase: 'databaseAdmin:errors.protectedDatabase',
  /** Typed confirmation missing or wrong. */
  confirmationRequired: 'databaseAdmin:errors.confirmationRequired',
  /** A collection or view with that name already exists. */
  alreadyExists: 'databaseAdmin:errors.alreadyExists',
  /** The collection (or database) does not exist. */
  notFound: 'databaseAdmin:errors.notFound',
  /** Rename to the same name. */
  sameName: 'databaseAdmin:errors.sameName',
  /** Options that do not fit the kind (size on a view, pipeline on a collection…). */
  invalidOptions: 'databaseAdmin:errors.invalidOptions',
  /** The pipeline text is not an array of stage documents. */
  pipelineNotArray: 'databaseAdmin:errors.pipelineNotArray'
} as const

/** Databases Mongrove never drops. */
export const PROTECTED_DATABASES: readonly string[] = ['admin', 'config', 'local']
