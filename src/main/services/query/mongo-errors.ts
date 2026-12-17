import {
  MongoError,
  MongoNetworkError,
  MongoNotConnectedError,
  MongoServerClosedError,
  MongoServerError,
  MongoServerSelectionError,
  MongoTopologyClosedError
} from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { indexNameFromMessage } from '@shared/documents/write-error-summary'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { WriteErrorDetails } from '@shared/types/write-errors'
import { IpcRequestError } from '../../ipc/errors'
import { scrubMessage } from '../connections/connection-errors'
import { bsonToNumber } from './bson-number'

const MAX_TIME_MS_EXPIRED = 50
const UNAUTHORIZED = 13
export const DUPLICATE_KEY = 11000
export const DOCUMENT_VALIDATION_FAILURE = 121

/** The fields of a server write error (a `MongoServerError` or one raw `writeErrors` item). */
interface RawWriteError {
  code?: unknown
  errmsg?: unknown
  message?: unknown
  keyPattern?: unknown
  keyValue?: unknown
  errInfo?: unknown
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** EJSON of a server value, or nothing when it cannot be serialised. */
function ejson(value: unknown): WriteErrorDetails['errInfo'] {
  if (!isObject(value)) return undefined
  try {
    return toIpc(value)
  } catch {
    return undefined
  }
}

/**
 * The details of a duplicate-key or document-validation write error: index name, key
 * pattern and duplicated value (E11000), or the server's `errInfo` (121). Accepts a
 * `MongoServerError` (whose server fields are copied on it by the driver), a
 * `MongoBulkWriteError` (its first write error), a driver `WriteError` (fields under `err`)
 * or a raw `writeErrors` item. Undefined for other errors.
 */
export function writeErrorDetails(error: unknown): WriteErrorDetails | undefined {
  if (!isObject(error)) return undefined
  // A `MongoBulkWriteError` (insertMany, bulkWrite): the first refused document.
  const writeErrors = error['writeErrors']
  if (Array.isArray(writeErrors) && writeErrors.length > 0) {
    return writeErrorDetails(writeErrors[0])
  }
  const raw = (isObject(error['err']) ? error['err'] : error) as RawWriteError
  const code = bsonToNumber(raw.code ?? error['code'])
  if (code === DUPLICATE_KEY) {
    const details: WriteErrorDetails = {}
    const message =
      typeof raw.errmsg === 'string'
        ? raw.errmsg
        : typeof raw.message === 'string'
          ? raw.message
          : ''
    const indexName = indexNameFromMessage(message)
    if (indexName) details.indexName = indexName
    const keyPattern = ejson(raw.keyPattern)
    if (keyPattern) details.keyPattern = keyPattern
    const keyValue = ejson(raw.keyValue)
    if (keyValue) details.keyValue = keyValue
    return Object.keys(details).length > 0 ? details : undefined
  }
  if (code === DOCUMENT_VALIDATION_FAILURE) {
    const errInfo = ejson(raw.errInfo ?? error['errInfo'])
    return errInfo ? { errInfo } : undefined
  }
  return undefined
}

/**
 * True for an authorization error: the connected user lacks the privilege (code 13,
 * `Unauthorized`). The code may be a BSON wrapper when read with `promoteValues: false`.
 */
export function isUnauthorizedError(error: unknown): boolean {
  if (!(error instanceof MongoServerError)) return false
  return bsonToNumber(error.code) === UNAUTHORIZED || error.codeName === 'Unauthorized'
}

/**
 * True when the server could not be reached: the connection dropped (network error), no
 * server answered in time (server selection), or the client was closed meanwhile.
 */
export function isConnectionLostError(error: unknown): boolean {
  return (
    error instanceof MongoNetworkError ||
    error instanceof MongoServerSelectionError ||
    error instanceof MongoTopologyClosedError ||
    error instanceof MongoServerClosedError ||
    error instanceof MongoNotConnectedError
  )
}

/**
 * Converts an error thrown while talking to MongoDB into a safe `IpcRequestError`:
 * - `aborted` (the user pressed Stop) → `errors:query.cancelled`;
 * - MaxTimeMSExpired → `errors:query.timeout` with the server message;
 * - Unauthorized (13) → `errors:query.notAuthorized` with the server message;
 * - network and server selection errors → `errors:query.connectionLost` with the driver message;
 * - any other server/driver error → `errors:query.server` with its message (server messages
 *   are shown as they are, not translated);
 * - `IpcRequestError`s pass through; anything else is rethrown (logged as internal).
 */
export function toQueryError(error: unknown, aborted = false): unknown {
  if (aborted) return new IpcRequestError(QUERY_ERROR_CODES.cancelled, 'Operation cancelled')
  if (error instanceof IpcRequestError) return error
  if (error instanceof MongoServerError) {
    const message = error.errmsg ?? error.message
    if (isUnauthorizedError(error)) {
      return new IpcRequestError(QUERY_ERROR_CODES.notAuthorized, message)
    }
    const timedOut = error.code === MAX_TIME_MS_EXPIRED || error.codeName === 'MaxTimeMSExpired'
    return new IpcRequestError(
      timedOut ? QUERY_ERROR_CODES.timeout : QUERY_ERROR_CODES.server,
      message,
      // A write refused by an `$out` / `$merge` stage or a shell write: which index or rule.
      writeErrorDetails(error)
    )
  }
  if (isConnectionLostError(error)) {
    return new IpcRequestError(
      QUERY_ERROR_CODES.connectionLost,
      scrubMessage((error as Error).message)
    )
  }
  if (error instanceof MongoError) {
    return new IpcRequestError(QUERY_ERROR_CODES.server, error.message)
  }
  return error
}

export function isServerErrorCode(error: unknown, ...codes: number[]): boolean {
  return error instanceof MongoServerError && typeof error.code === 'number'
    ? codes.includes(error.code)
    : false
}
