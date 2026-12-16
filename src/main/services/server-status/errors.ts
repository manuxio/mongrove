import { MongoServerError } from 'mongodb'
import { SERVER_STATUS_ERROR_CODES } from '@shared/types/server-status'
import { IpcRequestError } from '../../ipc/errors'
import { bsonToNumber } from '../query/bson-number'
import { toQueryError } from '../query/mongo-errors'

export const UNAUTHORIZED = 13
const ILLEGAL_OPERATION = 20
const COMMAND_NOT_FOUND = 59
const COMMAND_NOT_SUPPORTED = 115
/** Atlas shared tiers answer unsupported commands with `AtlasError` 8000. */
const ATLAS_ERROR = 8000

const NOT_SUPPORTED = [ILLEGAL_OPERATION, COMMAND_NOT_FOUND, COMMAND_NOT_SUPPORTED, ATLAS_ERROR]

/** The numeric code of a server error (it may be a BSON wrapper with `promoteValues: false`). */
export function serverErrorCode(error: unknown): number | undefined {
  if (!(error instanceof MongoServerError)) return undefined
  return bsonToNumber(error.code)
}

export function isUnauthorized(error: unknown): boolean {
  return (
    serverErrorCode(error) === UNAUTHORIZED ||
    (error instanceof MongoServerError && error.codeName === 'Unauthorized')
  )
}

/**
 * Converts a MongoDB error of the server status / profiler commands into a safe error:
 * missing privileges and unsupported deployments get their own codes (with the server
 * message), anything else goes through `toQueryError`.
 */
export function toServerStatusError(error: unknown): unknown {
  if (error instanceof MongoServerError) {
    const message = error.errmsg ?? error.message
    if (isUnauthorized(error)) {
      return new IpcRequestError(SERVER_STATUS_ERROR_CODES.notAllowed, message)
    }
    const code = serverErrorCode(error)
    if (code !== undefined && NOT_SUPPORTED.includes(code)) {
      return new IpcRequestError(SERVER_STATUS_ERROR_CODES.notSupported, message)
    }
  }
  return toQueryError(error)
}
