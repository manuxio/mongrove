/**
 * `/api/gridfs/<token>` (features/gridfs.md, "Media and download streaming"):
 * - `GET` / `HEAD`: streams a file of a media or download link, with Range support;
 * - `POST`: the body of a one-time upload link, streamed into the bucket.
 * Every request needs the session cookie of the session that created the link, and the
 * user's access to the connection is checked again (read; write for uploads).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { toIpc } from '@shared/bson-serialize'
import { GRIDFS_ERROR_CODES, type GridFsUploadResult } from '@shared/types/gridfs'
import { IpcRequestError } from '../../main/ipc/errors'
import {
  isLinkToken,
  type GridFsLinks,
  type GridFsLinkTarget
} from '../../main/services/gridfs/gridfs-links'
import { FILE_RESPONSE_HEADERS, fileResponse } from '../../main/services/gridfs/media-http'
import type { ConnectionServices } from '../../main/services/connections'
import type { AccessStore } from '../access/access-store'
import { SESSION_COOKIE, type Session, type SessionStore } from '../auth/session-store'
import type { SharedConnections } from '../connections/shared-connections'
import { cookieOf, isSameOrigin } from '../http/request'
import type { UserDataRegistry } from '../users/user-data'
import { GRIDFS_ROUTE_PREFIX, gridFsServiceFor } from './register-gridfs-ipc'

export { GRIDFS_ROUTE_PREFIX }

export interface GridFsRouteDeps {
  sessions: SessionStore
  access: AccessStore
  connections: ConnectionServices
  shared: SharedConnections
  users: UserDataRegistry
  links: GridFsLinks
  allowedOrigins: ReadonlySet<string>
  maxUploadBytes: number
  log: (message: string) => void
}

function answer(response: ServerResponse, status: number, body = '', type = 'text/plain'): void {
  if (response.headersSent) {
    response.destroy()
    return
  }
  for (const [name, value] of Object.entries(FILE_RESPONSE_HEADERS)) response.setHeader(name, value)
  response.statusCode = status
  response.setHeader('Content-Type', `${type}; charset=utf-8`)
  response.end(body)
}

/** The link's target when `session` may use it; undefined otherwise (unknown, expired, other user). */
function ownedTarget(
  links: GridFsLinks,
  token: string,
  session: Session
): GridFsLinkTarget | undefined {
  const target = links.peek(token)
  if (!target || target.owner !== session.user.sub || target.sessionId !== session.id) {
    return undefined
  }
  return target
}

/** Handles a request under `/api/gridfs/`. */
export async function handleGridFsRoute(
  deps: GridFsRouteDeps,
  request: IncomingMessage,
  response: ServerResponse,
  path: string
): Promise<void> {
  const token = path.slice(GRIDFS_ROUTE_PREFIX.length)
  const method = request.method ?? 'GET'
  if (!isLinkToken(token)) return answer(response, 404, 'Not Found')
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
    response.setHeader('Allow', 'GET, HEAD, POST')
    return answer(response, 405, 'Method Not Allowed')
  }
  if (method === 'POST' && !isSameOrigin(request, deps.allowedOrigins)) {
    return answer(response, 403, 'Forbidden')
  }
  const session = await deps.sessions.touch(cookieOf(request, SESSION_COOKIE))
  if (!session) return answer(response, 401, 'Unauthorized')
  const target = ownedTarget(deps.links, token, session)
  if (!target || (method === 'POST') !== (target.kind === 'upload')) {
    return answer(response, 404, 'Not Found')
  }
  const sub = session.user.sub
  const access = deps.access.accessFor(sub, target.connectionId)
  if (access === null || (method === 'POST' && access !== 'readwrite')) {
    return answer(response, 403, 'Forbidden')
  }
  const service = await gridFsServiceFor(deps, sub)

  if (method === 'POST') {
    deps.links.take(token)
    return upload(deps, service, target, request, response)
  }
  deps.links.use(token)
  try {
    const result = await fileResponse(
      service,
      { ...target, kind: target.kind === 'download' ? 'download' : 'media' },
      { method, range: request.headers.range }
    )
    response.writeHead(result.status, result.headers)
    if (!result.body) {
      response.end()
      return
    }
    await pipeline(result.body, response).catch(() => {
      // The client went away (seeking, closed tab): nothing to report.
    })
  } catch (error) {
    if (error instanceof IpcRequestError) return answer(response, 409, 'Conflict')
    deps.log(`[gridfs] download failed: ${error instanceof Error ? error.message : String(error)}`)
    return answer(response, 502, 'Bad Gateway')
  }
}

async function upload(
  deps: GridFsRouteDeps,
  service: Awaited<ReturnType<typeof gridFsServiceFor>>,
  target: GridFsLinkTarget,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  const declared = Number(request.headers['content-length'])
  if (Number.isFinite(declared) && declared > deps.maxUploadBytes) {
    response.setHeader('Connection', 'close')
    answer(response, 413, 'Payload Too Large')
    request.destroy()
    return
  }
  const controller = new AbortController()
  // The client went away before the body ended: abort (the written chunks are removed).
  const onClose = (): void => {
    if (!request.complete) controller.abort(new Error('Client disconnected'))
  }
  request.on('close', onClose)
  try {
    const result = await service.upload(target, target.upload?.filename ?? '', request, {
      contentType: target.upload?.contentType ?? null,
      maxBytes: deps.maxUploadBytes,
      signal: controller.signal
    })
    const body: GridFsUploadResult = { id: toIpc(result.id), bytes: result.bytes }
    answer(response, 201, JSON.stringify(body), 'application/json')
  } catch (error) {
    if (error instanceof IpcRequestError && error.code === GRIDFS_ERROR_CODES.tooLarge) {
      response.setHeader('Connection', 'close')
      answer(response, 413, 'Payload Too Large')
      request.destroy()
      return
    }
    if (controller.signal.aborted) {
      response.destroy()
      return
    }
    deps.log(`[gridfs] upload failed: ${error instanceof Error ? error.message : String(error)}`)
    answer(response, error instanceof IpcRequestError ? 409 : 502, 'Upload failed')
  } finally {
    request.off('close', onClose)
  }
}
