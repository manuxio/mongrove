import { IPC } from '@shared/ipc-contract'
import {
  MAX_SHELL_CODE_LENGTH,
  type ShellCompleteRequest,
  type ShellEvaluateRequest,
  type ShellSessionRequest,
  type ShellSetLockedRequest,
  type ShellStartRequest
} from '@shared/types/shell'
import type { ShellOwner, ShellService } from '../services/shell/shell-service'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

/** Upper bound of session and run ids (UUIDs in practice). */
export const MAX_SHELL_ID_LENGTH = 100

function code(request: Record<string, unknown>): string {
  const value = request['code']
  if (typeof value !== 'string' || value.length > MAX_SHELL_CODE_LENGTH) {
    throw invalidRequest(`code must be a string of at most ${MAX_SHELL_CODE_LENGTH} characters`)
  }
  return value
}

function flag(request: Record<string, unknown>, field: string): boolean {
  const value = request[field]
  if (typeof value !== 'boolean') throw invalidRequest(`${field} must be a boolean`)
  return value
}

const sessionId = (request: Record<string, unknown>): string =>
  requireName(request, 'sessionId', MAX_SHELL_ID_LENGTH)

export function validateShellStartRequest(raw: unknown): ShellStartRequest {
  const request = plainObjectRequest(raw)
  return {
    connectionId: requireName(request, 'connectionId'),
    database: requireName(request, 'database'),
    locked: flag(request, 'locked')
  }
}

export function validateShellEvaluateRequest(raw: unknown): ShellEvaluateRequest {
  const request = plainObjectRequest(raw)
  return {
    sessionId: sessionId(request),
    runId: requireName(request, 'runId', MAX_SHELL_ID_LENGTH),
    code: code(request)
  }
}

export function validateShellCompleteRequest(raw: unknown): ShellCompleteRequest {
  const request = plainObjectRequest(raw)
  return { sessionId: sessionId(request), code: code(request) }
}

export function validateShellSetLockedRequest(raw: unknown): ShellSetLockedRequest {
  const request = plainObjectRequest(raw)
  return { sessionId: sessionId(request), locked: flag(request, 'locked') }
}

export function validateShellSessionRequest(raw: unknown): ShellSessionRequest {
  return { sessionId: sessionId(plainObjectRequest(raw)) }
}

/**
 * The owner of the sessions a request may drive, derived from the event (never from the
 * request): the browser tab's socket in server mode, the sending webContents in the desktop
 * app. Output events of a session go to its owner only.
 */
export function shellOwnerOf(event: InvokeEventLike): ShellOwner {
  if (event.user) return { key: shellSocketKey(event.user.socketId), sub: event.user.user.sub }
  if (event.sender) return { key: shellWindowKey(event.sender.id) }
  throw invalidRequest('Unknown window')
}

const WINDOW_PREFIX = 'window:'
const SOCKET_PREFIX = 'socket:'

/** Owner key of a desktop webContents. */
export const shellWindowKey = (webContentsId: number): string => `${WINDOW_PREFIX}${webContentsId}`
/** Owner key of a server-mode socket (one per browser tab). */
export const shellSocketKey = (socketId: number): string => `${SOCKET_PREFIX}${socketId}`

function idOf(key: string, prefix: string): number | undefined {
  if (!key.startsWith(prefix)) return undefined
  const id = Number(key.slice(prefix.length))
  return Number.isSafeInteger(id) ? id : undefined
}

/** The webContents id of a desktop owner key, if it is one. */
export const webContentsIdOf = (key: string): number | undefined => idOf(key, WINDOW_PREFIX)
/** The socket id of a server-mode owner key, if it is one. */
export const socketIdOf = (key: string): number | undefined => idOf(key, SOCKET_PREFIX)

/** What the shell IPC needs from the `ShellService` (faked in tests). */
export type ShellSessions = Pick<
  ShellService,
  'start' | 'evaluate' | 'complete' | 'setLocked' | 'interrupt' | 'restart' | 'close'
>

export interface ShellIpcDependencies {
  shell: ShellSessions
  /**
   * Checks run before a session starts; throws to refuse (server mode: the user must have
   * opened the connection).
   */
  checkStart?(owner: ShellOwner, request: ShellStartRequest): void
  /** A session started (desktop: watch the window, to close its sessions when it goes). */
  onStarted?(owner: ShellOwner, event: InvokeEventLike): void
}

export function registerShellIpc(registrar: IpcRegistrar, deps: ShellIpcDependencies): void {
  const { shell } = deps
  registrar.handle(
    IPC.shell.start,
    async (request, event) => {
      const owner = shellOwnerOf(event)
      deps.checkStart?.(owner, request)
      const response = await shell.start(owner, request)
      deps.onStarted?.(owner, event)
      return response
    },
    validateShellStartRequest
  )
  registrar.handle(
    IPC.shell.evaluate,
    (request, event) => shell.evaluate(shellOwnerOf(event), request),
    validateShellEvaluateRequest
  )
  registrar.handle(
    IPC.shell.complete,
    (request, event) => shell.complete(shellOwnerOf(event), request),
    validateShellCompleteRequest
  )
  registrar.handle(
    IPC.shell.setLocked,
    (request, event) => shell.setLocked(shellOwnerOf(event), request),
    validateShellSetLockedRequest
  )
  registrar.handle(
    IPC.shell.interrupt,
    (request, event) => shell.interrupt(shellOwnerOf(event), request),
    validateShellSessionRequest
  )
  registrar.handle(
    IPC.shell.restart,
    (request, event) => shell.restart(shellOwnerOf(event), request),
    validateShellSessionRequest
  )
  registrar.handle(
    IPC.shell.close,
    (request, event) => shell.close(shellOwnerOf(event), request),
    validateShellSessionRequest
  )
}
