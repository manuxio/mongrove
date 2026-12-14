/**
 * Error codes returned by IPC handlers. Each code is also the i18n key the renderer uses to
 * show the error (namespace `errors`), so no user-visible text crosses IPC from Mongrove
 * itself. Errors coming from the MongoDB server keep their original message.
 */
export const IPC_ERROR_CODES = {
  /** The request payload failed validation in main. */
  invalidRequest: 'errors.ipc.invalidRequest',
  /** The sender is not one of Mongrove's own windows. */
  forbidden: 'errors.ipc.forbidden',
  /** Unexpected failure; details are logged in main, never sent to the renderer. */
  internal: 'errors.ipc.internal'
} as const

export type IpcErrorCode = (typeof IPC_ERROR_CODES)[keyof typeof IPC_ERROR_CODES] | (string & {})

/** A serialisable, safe error: no stack trace, no internal details. */
export interface IpcError {
  name: 'MongroveIpcError'
  code: IpcErrorCode
  /** Developer-oriented message (English, not translated). Show `code` to users instead. */
  message: string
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
