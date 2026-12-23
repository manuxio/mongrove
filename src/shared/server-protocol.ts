/**
 * Frames exchanged over the server-mode WebSocket (`/api/ws`). They carry the same
 * channels, requests, `IpcResult` envelopes and events as the Electron IPC contract, so the
 * renderer's `MongroveApi` behaves the same in both runtimes. Payloads are plain JSON
 * (BSON values are already canonical EJSON inside them).
 */
import type { EventChannel, EventPayload, InvokeChannel } from './ipc-contract'
import type { IpcResult } from './types/ipc'

export const SERVER_WS_PATH = '/api/ws'

/**
 * Optional query parameter of the WebSocket URL: a random key (8–128 characters of
 * `[A-Za-z0-9_-]`) that the browser tab keeps in `sessionStorage`, so that after a reload the
 * tab gets its own window session back (`/api/ws?window=<key>`).
 */
export const SERVER_WS_WINDOW_PARAM = 'window'

/** Largest request frame the server accepts, in bytes. */
export const SERVER_WS_MAX_FRAME = 16 * 1024 * 1024

/**
 * Largest result frame the server sends, in bytes. Higher than the request limit: a page of
 * large documents easily exceeds 16 MiB as canonical EJSON. It protects the memory of the
 * server and of the browser tab.
 */
export const SERVER_WS_MAX_RESPONSE = 64 * 1024 * 1024

/** Client → server: call an invoke channel. `id` is unique per socket. */
export interface InvokeFrame {
  type: 'invoke'
  id: number
  channel: InvokeChannel
  request?: unknown
}

/** Server → client: the result of an invoke. */
export interface ResultFrame {
  type: 'result'
  id: number
  result: IpcResult<unknown>
}

/** Server → client: an event (same channels as Electron's main → renderer events). */
export interface EventFrame<E extends EventChannel = EventChannel> {
  type: 'event'
  channel: E
  payload: EventPayload<E>
}

/** Server → client: the session ended (signed out, expired); the client must re-authenticate. */
export interface SessionEndedFrame {
  type: 'sessionEnded'
  reason: 'signedOut' | 'expired'
}

export type ClientFrame = InvokeFrame
export type ServerFrame = ResultFrame | EventFrame | SessionEndedFrame

/** HTTP endpoints of the server (besides the static renderer and the WebSocket). */
export const SERVER_HTTP = {
  login: '/auth/login',
  logout: '/auth/logout',
  /** OpenID Connect redirect URI (`MONGROVE_AUTH=oidc`). */
  callback: '/auth/callback',
  /** "You signed out" page, and the OpenID Connect post-logout redirect URI. */
  signedOut: '/auth/signed-out',
  /** Local accounts (`MONGROVE_AUTH=local`): password, authenticator, recovery codes. */
  account: '/auth/account',
  healthz: '/healthz',
  readyz: '/readyz',
  /**
   * Import files (features/import-export.md): `POST` with the raw file as body and the file
   * name in the `name` query parameter; answers `{ "id": "<upload id>" }` (JSON).
   */
  transferUpload: '/api/transfers/upload',
  /** Export downloads: `GET <prefix><token>` (the token of `JobResult.download`). */
  transferDownloadPrefix: '/api/transfers/download/'
} as const

/** Response of `SERVER_HTTP.transferUpload`. */
export interface TransferUploadResponse {
  id: string
  size: number
}
