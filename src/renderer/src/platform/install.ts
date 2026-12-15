import { SERVER_HTTP } from '@shared/server-protocol'
import type { RpcSocket } from './rpc-socket'
import { endSession, useServerConnection } from './server-connection'
import { createWebApi } from './web-api'

let webSocket: RpcSocket | null = null

/** The server socket in the browser; null in Electron. */
export function serverSocket(): RpcSocket | null {
  return webSocket
}

/**
 * Probe used after a failed reconnect: without a session the server answers the app's URL
 * with a redirect to the sign-in page (or 401).
 */
async function sessionGone(): Promise<boolean> {
  const response = await fetch(window.location.pathname, {
    method: 'GET',
    redirect: 'manual',
    cache: 'no-store',
    credentials: 'same-origin'
  })
  if (response.type === 'opaqueredirect') return true
  if (response.status === 401) return true
  return response.redirected && new URL(response.url).pathname === SERVER_HTTP.login
}

/**
 * Makes sure `window.api` exists before rendering: Electron's preload provides it; in a
 * browser it is created over the server WebSocket.
 */
export function installPlatformApi(): void {
  const w = window as unknown as { api?: Window['api'] }
  if (w.api) return
  const { api, socket } = createWebApi({
    onStateChange: (state) => useServerConnection.setState({ socket: state }),
    onSessionEnded: endSession,
    checkSessionGone: sessionGone
  })
  useServerConnection.setState({ socket: socket.state })
  window.addEventListener('online', () => socket.retryNow())
  webSocket = socket
  w.api = api
}
