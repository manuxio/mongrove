import { MongoError, MongoServerError } from 'mongodb'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { IpcRequestError } from '../../ipc/errors'

const MAX_TIME_MS_EXPIRED = 50

/**
 * Converts an error thrown while talking to MongoDB into a safe `IpcRequestError`:
 * - `aborted` (the user pressed Stop) → `errors:query.cancelled`;
 * - MaxTimeMSExpired → `errors:query.timeout` with the server message;
 * - any other server/driver error → `errors:query.server` with its message (server messages
 *   are shown as they are, not translated);
 * - `IpcRequestError`s pass through; anything else is rethrown (logged as internal).
 */
export function toQueryError(error: unknown, aborted = false): unknown {
  if (aborted) return new IpcRequestError(QUERY_ERROR_CODES.cancelled, 'Operation cancelled')
  if (error instanceof IpcRequestError) return error
  if (error instanceof MongoServerError) {
    const timedOut = error.code === MAX_TIME_MS_EXPIRED || error.codeName === 'MaxTimeMSExpired'
    return new IpcRequestError(
      timedOut ? QUERY_ERROR_CODES.timeout : QUERY_ERROR_CODES.server,
      error.errmsg ?? error.message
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
