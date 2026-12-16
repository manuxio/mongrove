import {
  MongoError,
  MongoNetworkError,
  MongoNotConnectedError,
  MongoServerClosedError,
  MongoServerError,
  MongoServerSelectionError,
  MongoTopologyClosedError
} from 'mongodb'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { IpcRequestError } from '../../ipc/errors'
import { scrubMessage } from '../connections/connection-errors'
import { bsonToNumber } from './bson-number'

const MAX_TIME_MS_EXPIRED = 50
const UNAUTHORIZED = 13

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
      message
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
