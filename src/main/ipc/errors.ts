import { IPC_ERROR_CODES, type IpcError, type IpcErrorCode } from '@shared/types/ipc'

/**
 * An error that is safe to send to the renderer as it is: its `code` is an i18n key and its
 * message is a short developer message without secrets or internals.
 */
export class IpcRequestError extends Error {
  override readonly name = 'IpcRequestError'

  constructor(
    readonly code: IpcErrorCode,
    message: string
  ) {
    super(message)
  }
}

export function invalidRequest(message: string): IpcRequestError {
  return new IpcRequestError(IPC_ERROR_CODES.invalidRequest, message)
}

/**
 * Converts anything thrown by a handler into a safe `IpcError`. Only `IpcRequestError`s keep
 * their code and message; any other error becomes a generic internal error (details are
 * logged in main by the caller, never sent to the renderer).
 */
export function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcRequestError) {
    return { name: 'MongroveIpcError', code: error.code, message: error.message }
  }
  return { name: 'MongroveIpcError', code: IPC_ERROR_CODES.internal, message: 'Internal error' }
}
