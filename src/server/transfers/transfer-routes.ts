/**
 * HTTP routes of import / export in server mode (features/import-export.md):
 * - `POST /api/transfers/upload?name=<file name>`: the raw file as body; needs a session,
 *   the same origin (CSRF) and write access to at least one connection; size-limited.
 * - `GET /api/transfers/download/<token>`: an export of the signed-in user.
 */
import { createReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { SERVER_HTTP, type TransferUploadResponse } from '@shared/server-protocol'
import { SESSION_COOKIE, type SessionStore } from '../auth/session-store'
import { cookieOf, isSameOrigin } from '../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../http/security-headers'
import { UploadTooLargeError, type TransferStore } from './transfer-store'

export interface TransferRouteContext {
  sessions: SessionStore
  transfers: TransferStore
  allowedOrigins: ReadonlySet<string>
  /** True when the user may write to at least one connection (imports only write). */
  canImport(sub: string): boolean
  log?: (message: string, error?: unknown) => void
}

function sendStatus(response: ServerResponse, status: number, text: string): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(text)
}

/** `Content-Disposition` with an ASCII fallback and the UTF-8 name (RFC 6266 / 5987). */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

async function upload(
  context: TransferRouteContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<void> {
  if (request.method !== 'POST') return sendStatus(response, 405, 'Method Not Allowed')
  const session = await context.sessions.touch(cookieOf(request, SESSION_COOKIE))
  if (!session) return sendStatus(response, 401, 'Unauthorized')
  if (!isSameOrigin(request, context.allowedOrigins)) return sendStatus(response, 403, 'Forbidden')
  if (!context.canImport(session.user.sub)) return sendStatus(response, 403, 'Forbidden')
  const declared = Number(request.headers['content-length'])
  if (Number.isFinite(declared) && declared > context.transfers.maxUploadBytes) {
    response.setHeader('Connection', 'close')
    sendStatus(response, 413, 'Payload Too Large')
    request.resume()
    return
  }
  try {
    const result: TransferUploadResponse = await context.transfers.receive(
      session.user.sub,
      url.searchParams.get('name'),
      request
    )
    setSecurityHeaders(response, PAGE_CSP)
    response.statusCode = 200
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.end(JSON.stringify(result))
  } catch (error) {
    if (error instanceof UploadTooLargeError) {
      response.setHeader('Connection', 'close')
      sendStatus(response, 413, 'Payload Too Large')
      request.resume()
      return
    }
    context.log?.('[transfers] upload failed', error)
    if (!response.headersSent) sendStatus(response, 400, 'Upload failed')
  }
}

async function download(
  context: TransferRouteContext,
  request: IncomingMessage,
  response: ServerResponse,
  token: string
): Promise<void> {
  const method = request.method ?? 'GET'
  if (method !== 'GET' && method !== 'HEAD') return sendStatus(response, 405, 'Method Not Allowed')
  const session = await context.sessions.touch(cookieOf(request, SESSION_COOKIE))
  if (!session) return sendStatus(response, 401, 'Unauthorized')
  // Unknown, expired and other users' tokens look the same.
  const file = context.transfers.download(session.user.sub, token)
  if (!file) return sendStatus(response, 404, 'Not Found')
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = 200
  response.setHeader('Content-Type', 'application/octet-stream')
  response.setHeader('Content-Length', String(file.size))
  response.setHeader('Content-Disposition', contentDisposition(file.fileName))
  response.setHeader('Cache-Control', 'no-store')
  if (method === 'HEAD') {
    response.end()
    return
  }
  try {
    await pipeline(createReadStream(file.path), response)
  } catch (error) {
    // The browser went away, or the file expired meanwhile.
    if (!response.headersSent) sendStatus(response, 404, 'Not Found')
    else response.destroy()
    if ((error as { code?: unknown }).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      context.log?.('[transfers] download failed', error)
    }
  }
}

/** Handles the transfer routes; returns false for any other path. */
export async function handleTransferRequest(
  context: TransferRouteContext,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<boolean> {
  if (url.pathname === SERVER_HTTP.transferUpload) {
    await upload(context, request, response, url)
    return true
  }
  if (url.pathname.startsWith(SERVER_HTTP.transferDownloadPrefix)) {
    let token: string
    try {
      token = decodeURIComponent(url.pathname.slice(SERVER_HTTP.transferDownloadPrefix.length))
    } catch {
      sendStatus(response, 404, 'Not Found')
      return true
    }
    await download(context, request, response, token)
    return true
  }
  return false
}
