import { create } from 'zustand'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { SessionEndReason, SocketState } from './rpc-socket'

export interface ServerConnectionState {
  /** State of the server WebSocket; always `connected` in the desktop app. */
  socket: SocketState
  /** Set when the session ended: the notice is shown, then the page goes to sign-in. */
  sessionEnded: SessionEndReason | null
}

/** Server-mode transport state, for the status bar and the session-ended notice. */
export const useServerConnection = create<ServerConnectionState>()(() => ({
  socket: 'connected',
  sessionEnded: null
}))

/** Time the "session ended" notice stays before the page goes to the sign-in page. */
export const SESSION_END_REDIRECT_MS = 2500

interface LocationLike {
  pathname: string
  search: string
  hash: string
}

/** The sign-in URL that brings the user back to `location` afterwards. */
export function loginUrl(location: LocationLike): string {
  const returnTo = `${location.pathname}${location.search}${location.hash}`
  return `${SERVER_HTTP.login}?returnTo=${encodeURIComponent(returnTo)}`
}

let redirectTimer: ReturnType<typeof setTimeout> | null = null

/** Shows the notice, then sends the page to the sign-in flow. */
export function endSession(reason: SessionEndReason): void {
  if (useServerConnection.getState().sessionEnded) return
  useServerConnection.setState({ sessionEnded: reason })
  redirectTimer = setTimeout(goToLogin, SESSION_END_REDIRECT_MS)
}

/** Goes to the sign-in page now. */
export function goToLogin(): void {
  if (redirectTimer) clearTimeout(redirectTimer)
  redirectTimer = null
  window.location.assign(loginUrl(window.location))
}
