import type { IncomingMessage } from 'node:http'
import { STATUS_CODES } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type PerMessageDeflateOptions, type RawData } from 'ws'
import {
  SERVER_WS_MAX_FRAME,
  SERVER_WS_MAX_RESPONSE,
  SERVER_WS_PATH,
  SERVER_WS_WINDOW_PARAM,
  type ServerFrame
} from '@shared/server-protocol'
import { AUTH_ERROR_CODES, IPC_ERROR_CODES } from '@shared/types/ipc'
import type { ServerApp } from '../app'
import { localeFromAcceptLanguage } from '../auth/language'
import type { Session } from '../auth/session-store'
import type { ClientSocket } from './socket-hub'

export const PING_INTERVAL_MS = 30_000
/** Missed pings allowed while data is still being sent: the ping waits behind a large result. */
export const MAX_MISSED_PINGS_SENDING = 10
const WINDOW_KEY = /^[A-Za-z0-9_-]{8,128}$/
const MAX_CHANNEL_LENGTH = 64
/** Close codes (RFC 6455). */
const CLOSE_UNSUPPORTED_DATA = 1003
const CLOSE_INVALID_PAYLOAD = 1007
const CLOSE_POLICY_VIOLATION = 1008

/**
 * Compression of the frames (`permessage-deflate`, negotiated by the browser). Canonical EJSON
 * repeats its keys and type names, so results shrink several times. Level 1: higher levels
 * cost much more CPU for little gain. No context is kept between messages: it would hold
 * memory for every open tab.
 */
export const COMPRESSION: PerMessageDeflateOptions = {
  threshold: 4096,
  zlibDeflateOptions: { level: 1 },
  serverNoContextTakeover: true,
  clientNoContextTakeover: true
}

/**
 * Whether a socket that has not answered its last `missed` pings is dead. While data is still
 * waiting to be sent, a slow link may simply not have delivered the ping yet.
 */
export function isSocketDead(missed: number, bufferedAmount: number): boolean {
  return missed >= (bufferedAmount > 0 ? MAX_MISSED_PINGS_SENDING : 1)
}

export interface WebSocketEndpoint {
  /** Handles an HTTP upgrade request (the `upgrade` event of the HTTP server). */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void
  close(): void
}

function rejectUpgrade(socket: Duplex, status: number): void {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
  )
  socket.destroy()
}

/**
 * Why an upgrade is refused, or null to accept it (features/server-mode.md, "Upgrade
 * checks"): wrong path 404, foreign `Origin` 403, no valid session 401.
 */
export async function checkUpgrade(
  app: Pick<ServerApp, 'config' | 'sessions'>,
  request: IncomingMessage
): Promise<{ status: number } | { session: Session }> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.pathname !== SERVER_WS_PATH) return { status: 404 }
  const origin = request.headers.origin
  if (origin === undefined || !app.config.allowedOrigins.has(origin)) return { status: 403 }
  const session = await app.sessions.touch(app.sessions.idOf(request))
  if (!session) return { status: 401 }
  return { session }
}

interface ParsedFrame {
  id: number
  channel: string
  request: unknown
}

/** Parses a client frame; null for anything that is not a well-formed invoke frame. */
export function parseClientFrame(text: string): ParsedFrame | 'invalidJson' | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return 'invalidJson'
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const frame = value as Record<string, unknown>
  const { type, id, channel } = frame
  if (type !== 'invoke' || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) {
    return null
  }
  if (typeof channel !== 'string' || channel.length === 0 || channel.length > MAX_CHANNEL_LENGTH) {
    return null
  }
  return { id, channel, request: frame['request'] }
}

/**
 * The WebSocket endpoint (`/api/ws`): one socket per browser tab, carrying invoke frames
 * through the `ServerRegistrar` and the events the hub addresses to it.
 */
export function createWebSocketEndpoint(
  app: ServerApp,
  options: { pingIntervalMs?: number } = {}
): WebSocketEndpoint {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: SERVER_WS_MAX_FRAME,
    perMessageDeflate: COMPRESSION
  })
  /** Pings sent since the last pong. */
  const missedPings = new WeakMap<WebSocket, number>()

  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      const missed = missedPings.get(ws) ?? 0
      if (isSocketDead(missed, ws.bufferedAmount)) {
        ws.terminate()
        continue
      }
      missedPings.set(ws, missed + 1)
      ws.ping()
    }
  }, options.pingIntervalMs ?? PING_INTERVAL_MS)
  pinger.unref()

  const onConnection = (ws: WebSocket, request: IncomingMessage, session: Session): void => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const key = url.searchParams.get(SERVER_WS_WINDOW_PARAM)
    const windowKey = key !== null && WINDOW_KEY.test(key) ? key : null
    const send = (frame: ServerFrame): void => {
      if (ws.readyState !== WebSocket.OPEN) return
      let text = JSON.stringify(frame)
      if (frame.type === 'result' && Buffer.byteLength(text) > SERVER_WS_MAX_RESPONSE) {
        text = JSON.stringify({
          type: 'result',
          id: frame.id,
          result: {
            ok: false,
            error: {
              name: 'MongroveIpcError',
              code: IPC_ERROR_CODES.responseTooLarge,
              message: 'Response too large: request fewer documents'
            }
          }
        } satisfies ServerFrame)
      }
      ws.send(text)
    }
    const client: ClientSocket = {
      id: app.hub.nextId(),
      sessionId: session.id,
      user: session.user,
      locale: localeFromAcceptLanguage(request.headers['accept-language']),
      windowId: undefined,
      lastActiveAt: Date.now(),
      send,
      close: (code, reason) => ws.close(code, reason)
    }
    app.hub.add(client)
    ws.on('pong', () => missedPings.set(ws, 0))

    // Frames wait until the tab has its window (session.load needs it).
    const ready = app.users.get(session.user.sub).then((data) => {
      client.windowId = data.attach(windowKey)
      if (ws.readyState !== WebSocket.OPEN) data.detach(client.windowId)
      return data
    })
    ready.catch((error: unknown) => {
      console.error('[ws] cannot load the user data', error)
      ws.close(1011, 'Internal error')
    })

    const handle = async (text: string): Promise<void> => {
      const frame = parseClientFrame(text)
      if (frame === 'invalidJson') return ws.close(CLOSE_INVALID_PAYLOAD, 'Invalid JSON')
      if (frame === null) return ws.close(CLOSE_POLICY_VIOLATION, 'Invalid frame')
      client.lastActiveAt = Date.now()
      const current = await app.sessions.touch(session.id)
      if (!current) {
        send({
          type: 'result',
          id: frame.id,
          result: {
            ok: false,
            error: {
              name: 'MongroveIpcError',
              code: AUTH_ERROR_CODES.sessionExpired,
              message: 'Session expired'
            }
          }
        })
        app.hub.endSession(session.id, 'expired')
        return
      }
      const result = await app.registrar.invoke(frame.channel, frame.request, {
        user: current.user,
        sessionId: current.id,
        socketId: client.id
      })
      send({ type: 'result', id: frame.id, result })
    }

    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        ws.close(CLOSE_UNSUPPORTED_DATA, 'Binary frames are not supported')
        return
      }
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data as ArrayBuffer).toString('utf8')
      void ready
        .then(() => handle(text))
        .catch((error: unknown) => {
          console.error('[ws] frame failed', error)
        })
    })

    ws.on('close', () => {
      app.hub.remove(client.id)
      app.onSocketClosed(client.id)
      void ready
        .then((data) => {
          if (client.windowId !== undefined) data.detach(client.windowId)
        })
        .catch(() => undefined)
    })
    ws.on('error', () => ws.terminate())
  }

  return {
    handleUpgrade(request, socket, head) {
      checkUpgrade(app, request)
        .then((check) => {
          if ('status' in check) {
            rejectUpgrade(socket, check.status)
            return
          }
          if (socket.destroyed) return
          wss.handleUpgrade(request, socket, head, (ws) => onConnection(ws, request, check.session))
        })
        .catch((error: unknown) => {
          console.error('[ws] upgrade failed', error)
          rejectUpgrade(socket, 503)
        })
    },
    close() {
      clearInterval(pinger)
      for (const ws of wss.clients) ws.terminate()
      wss.close()
    }
  }
}
