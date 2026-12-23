import type { WriteErrorDetails } from './write-errors'

/**
 * Error codes returned by IPC handlers. Each code is also the i18n key the renderer uses to
 * show the error (namespace `errors`), so no user-visible text crosses IPC from Mongrove
 * itself. Errors coming from the MongoDB server keep their original message.
 */
export const IPC_ERROR_CODES = {
  /** The request payload failed validation in main. */
  invalidRequest: 'errors:ipc.invalidRequest',
  /** The sender is not one of Mongrove's own windows. */
  forbidden: 'errors:ipc.forbidden',
  /** Server mode: the result exceeds SERVER_WS_MAX_RESPONSE. */
  responseTooLarge: 'errors:ipc.responseTooLarge',
  /** Unexpected failure; details are logged in main, never sent to the renderer. */
  internal: 'errors:ipc.internal'
} as const

/** Authentication and authorization errors (server mode, features/server-mode.md). */
export const AUTH_ERROR_CODES = {
  /** No valid session: sign in again. */
  unauthenticated: 'errors:auth.unauthenticated',
  /** Signed in, but this action needs more rights (admin, or access to the connection). */
  forbidden: 'errors:auth.forbidden',
  /** The user has read access only to this connection. */
  readOnlyAccess: 'errors:auth.readOnlyAccess',
  /**
   * Server mode: `$where`, `$function` and `$accumulator` run JavaScript on the database
   * server; users with read-only access to the connection may not use them.
   */
  serverJavaScript: 'errors:auth.serverJavaScript',
  /** The session expired while the request was running. */
  sessionExpired: 'errors:auth.sessionExpired'
} as const

/** Errors of the Administration page (server mode). */
export const ADMIN_ERROR_CODES = {
  /** A provider name already belongs to another group. */
  providerNameTaken: 'errors:admin.providerNameTaken',
  /** Local accounts are managed only with `MONGROVE_AUTH=local`. */
  localModeOnly: 'errors:admin.localModeOnly',
  /** Not a valid local username. */
  invalidUsername: 'errors:admin.invalidUsername',
  /** A local account with this username already exists. */
  localAccountExists: 'errors:admin.localAccountExists',
  /** No local account with this username. */
  localAccountUnknown: 'errors:admin.localAccountUnknown',
  /** The administrator configured in the deployment cannot be changed here. */
  localAdminProtected: 'errors:admin.localAdminProtected',
  /** Admins change their own account on the account page. */
  localSelf: 'errors:admin.localSelf'
} as const

export type IpcErrorCode = (typeof IPC_ERROR_CODES)[keyof typeof IPC_ERROR_CODES] | (string & {})

/** A serialisable, safe error: no stack trace, no internal details. */
export interface IpcError {
  name: 'MongroveIpcError'
  code: IpcErrorCode
  /** Developer-oriented message (English, not translated). Show `code` to users instead. */
  message: string
  /** A write refused by the server: duplicate key index and value, validation `errInfo`. */
  details?: WriteErrorDetails
}

/** Envelope every invoke handler returns, so errors keep their code across IPC. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError }

export function isIpcError(value: unknown): value is IpcError {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { name?: unknown }).name === 'MongroveIpcError' &&
    typeof (value as { code?: unknown }).code === 'string'
  )
}
