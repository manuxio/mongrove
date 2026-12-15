import type {
  EventChannel,
  EventPayload,
  InvokeChannel,
  InvokeRequest,
  InvokeResponse
} from '@shared/ipc-contract'
import type { CurrentUser } from '@shared/types/auth'
import { IPC_ERROR_CODES, type IpcResult } from '@shared/types/ipc'
import { IpcRequestError, invalidRequest, toIpcError } from './errors'
import { isTrustedSenderUrl, type SenderTrust } from './sender'

/** The subset of Electron's `IpcMainInvokeEvent` the handlers rely on. */
export interface InvokeEventLike {
  senderFrame: { url: string } | null
  /**
   * The sending webContents (its id identifies the window). Always present in Electron;
   * optional so tests of window-agnostic channels can omit it.
   */
  sender?: { id: number }
  /**
   * Server mode only (features/server-mode.md): who sent the request. Never set by Electron,
   * so desktop handlers can ignore it.
   */
  user?: InvokeUserContext
}

/** Per-socket context of a server-mode request. */
export interface InvokeUserContext {
  user: CurrentUser
  /** Server-side session id. Never log it. */
  sessionId: string
  /** The WebSocket the request came from (one per browser tab). */
  socketId: number
}

/** Turns the untrusted IPC argument into a typed request, or throws an `IpcRequestError`. */
export type RequestValidator<C extends InvokeChannel> = (raw: unknown) => InvokeRequest<C>

export type InvokeHandler<C extends InvokeChannel> = (
  request: InvokeRequest<C>,
  event: InvokeEventLike
) => InvokeResponse<C> | Promise<InvokeResponse<C>>

/** Registers typed invoke handlers (Electron's `ipcMain` in the app, a fake in tests). */
export interface IpcRegistrar {
  handle<C extends InvokeChannel>(
    channel: C,
    handler: InvokeHandler<C>,
    validate: RequestValidator<C>
  ): void
}

/** Sends an event to every renderer window. */
export type Broadcaster = <E extends EventChannel>(channel: E, payload: EventPayload<E>) => void

/** Validator for channels that take no request: any argument is ignored. */
export const noRequest = (): void => undefined

/** Validator for channels whose request must be a plain object (further checks by the caller). */
export function plainObjectRequest(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalidRequest('Request must be an object')
  }
  const proto = Object.getPrototypeOf(raw) as unknown
  if (proto !== Object.prototype && proto !== null)
    throw invalidRequest('Request must be an object')
  return raw as Record<string, unknown>
}

export type IpcLogger = (message: string, error: unknown) => void

const defaultLogger: IpcLogger = (message, error) => console.error(message, error)

/**
 * Runs one invoke and returns its `IpcResult` envelope: `run` does the checks, validation and
 * handler call; thrown errors become safe errors (only unexpected ones are logged). Shared by
 * Electron's `ipcMain` listener and the server-mode WebSocket.
 */
export async function invokeSafely<T>(
  channel: string,
  run: () => T | Promise<T>,
  log: IpcLogger = defaultLogger
): Promise<IpcResult<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    if (!(error instanceof IpcRequestError)) log(`[ipc] ${channel} failed`, error)
    return { ok: false, error: toIpcError(error) }
  }
}

/**
 * Wraps a typed handler into the function passed to `ipcMain.handle`:
 * 1. rejects senders that are not Mongrove's own pages;
 * 2. validates the request;
 * 3. runs the handler and returns an `IpcResult` envelope; thrown errors become safe errors.
 */
export function createInvokeListener<C extends InvokeChannel>(
  channel: C,
  handler: InvokeHandler<C>,
  validate: RequestValidator<C>,
  trust: SenderTrust,
  log: IpcLogger = defaultLogger
): (event: InvokeEventLike, ...args: unknown[]) => Promise<IpcResult<InvokeResponse<C>>> {
  return (event, ...args) =>
    invokeSafely(
      channel,
      async () => {
        if (!isTrustedSenderUrl(event.senderFrame?.url, trust)) {
          throw new IpcRequestError(IPC_ERROR_CODES.forbidden, 'Untrusted sender')
        }
        const request = validate(args[0])
        return handler(request, event)
      },
      log
    )
}
