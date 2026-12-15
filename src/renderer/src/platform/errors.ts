import { AUTH_ERROR_CODES, type IpcError } from '@shared/types/ipc'

/**
 * Errors raised by the browser transport itself (server mode). Like every IPC error code,
 * each one is also the i18n key shown to the user (namespace `errors`).
 */
export const SERVER_ERROR_CODES = {
  /** The WebSocket dropped while the call was running, or could not be re-opened. */
  disconnected: 'errors:server.disconnected',
  /** The request is larger than the server accepts (SERVER_WS_MAX_FRAME). */
  tooLarge: 'errors:server.tooLarge'
} as const

export function serverError(code: string, message: string): IpcError {
  return { name: 'MongroveIpcError', code, message }
}

/** True for the error codes that mean "the session is gone: sign in again". */
export function isSessionEndCode(code: string): boolean {
  return code === AUTH_ERROR_CODES.unauthenticated || code === AUTH_ERROR_CODES.sessionExpired
}
