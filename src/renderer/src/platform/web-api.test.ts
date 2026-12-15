import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import type { ClientFrame, ServerFrame } from '@shared/server-protocol'
import { AUTH_ERROR_CODES, IPC_ERROR_CODES, type IpcError } from '@shared/types/ipc'
import { SERVER_ERROR_CODES } from './errors'
import {
  backoffDelay,
  CLOSE_CODE_UNAUTHENTICATED,
  DEFAULT_BACKOFF,
  type SocketState,
  type WebSocketLike
} from './rpc-socket'
import { loginUrl } from './server-connection'
import { createWebApi, serverSocketUrl } from './web-api'

/** A WebSocket the test drives by hand. */
class FakeSocket implements WebSocketLike {
  readyState = 0
  sent: ClientFrame[] = []
  closed = false
  onopen: ((event: unknown) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ClientFrame)
  }
  close(): void {
    this.closed = true
    this.readyState = 3
  }
  // Test helpers
  open(): void {
    this.readyState = 1
    this.onopen?.({})
  }
  receive(frame: ServerFrame): void {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
  drop(code = 1006): void {
    this.readyState = 3
    this.onclose?.({ code })
  }
  last(): ClientFrame {
    const frame = this.sent[this.sent.length - 1]
    if (!frame) throw new Error('nothing sent')
    return frame
  }
}

function setup(options: { checkSessionGone?: () => Promise<boolean> } = {}) {
  const sockets: FakeSocket[] = []
  const states: SocketState[] = []
  const ended: string[] = []
  const { api, socket } = createWebApi({
    url: 'ws://example.test/api/ws',
    createSocket: (url) => {
      const fake = new FakeSocket(url)
      sockets.push(fake)
      return fake
    },
    random: () => 0,
    backoff: { baseMs: 100, maxMs: 1000, offlineAfter: 3 },
    onStateChange: (state) => states.push(state),
    onSessionEnded: (reason) => ended.push(reason),
    ...options
  })
  const current = (): FakeSocket => {
    const fake = sockets[sockets.length - 1]
    if (!fake) throw new Error('no socket')
    return fake
  }
  return { api, socket, sockets, states, ended, current }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createWebApi', () => {
  it('queues calls until the socket opens, then resolves with the result value', async () => {
    const { api, current } = setup()
    const promise = api.connections.connect('c1')
    expect(current().sent).toEqual([])
    current().open()
    expect(current().last()).toEqual({
      type: 'invoke',
      id: 1,
      channel: IPC.connections.connect,
      request: { connectionId: 'c1' }
    })
    current().receive({
      type: 'result',
      id: 1,
      result: { ok: true, value: { connectionId: 'c1', state: 'connected' } }
    })
    await expect(promise).resolves.toEqual({ connectionId: 'c1', state: 'connected' })
  })

  it('sends no request field for void channels', () => {
    const { api, current } = setup()
    current().open()
    void api.app.getInfo()
    expect(current().last()).toEqual({ type: 'invoke', id: 1, channel: IPC.app.getInfo })
  })

  it('rejects with the IpcError of an error envelope, like the preload', async () => {
    const { api, current } = setup()
    current().open()
    const promise = api.query.cancel('op1')
    const error: IpcError = {
      name: 'MongroveIpcError',
      code: 'errors:query.cancelled',
      message: 'x'
    }
    current().receive({ type: 'result', id: 1, result: { ok: false, error } })
    await expect(promise).rejects.toEqual(error)
  })

  it('turns a malformed error into the internal error', async () => {
    const { api, current } = setup()
    current().open()
    const promise = api.settings.get()
    current().receive({
      type: 'result',
      id: 1,
      result: { ok: false, error: { oops: true } as never }
    })
    await expect(promise).rejects.toMatchObject({ code: IPC_ERROR_CODES.internal })
  })

  it('matches results to calls by id, in any order', async () => {
    const { api, current } = setup()
    current().open()
    const a = api.connections.list()
    const b = api.connections.statuses()
    current().receive({ type: 'result', id: 2, result: { ok: true, value: ['b'] } })
    current().receive({ type: 'result', id: 1, result: { ok: true, value: ['a'] } })
    await expect(a).resolves.toEqual(['a'])
    await expect(b).resolves.toEqual(['b'])
  })

  it('dispatches events to their listeners until unsubscribed', () => {
    const { api, current } = setup()
    current().open()
    const statuses: unknown[] = []
    let accessChanges = 0
    const stop = api.connections.onStatus((status) => statuses.push(status))
    api.admin.onAccessChanged(() => accessChanges++)
    const status = { connectionId: 'c1', state: 'connected' as const }
    current().receive({ type: 'event', channel: IPC_EVENTS.connections.status, payload: status })
    current().receive({ type: 'event', channel: IPC_EVENTS.access.changed, payload: null })
    stop()
    current().receive({ type: 'event', channel: IPC_EVENTS.connections.status, payload: status })
    expect(statuses).toEqual([status])
    expect(accessChanges).toBe(1)
  })

  it('fails running calls on a drop, reconnects with backoff and resumes events', async () => {
    const { api, socket, sockets, states, current } = setup()
    current().open()
    const reconnected = vi.fn()
    socket.onReconnected(reconnected)
    const events: unknown[] = []
    api.connections.onChanged((list) => events.push(list))

    const running = api.query.find({} as never)
    current().drop()
    await expect(running).rejects.toMatchObject({ code: SERVER_ERROR_CODES.disconnected })
    expect(states).toEqual(['connected', 'reconnecting'])

    // A call made while reconnecting waits for the new socket.
    const waiting = api.connections.list()
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(backoffDelay(0, { baseMs: 100, maxMs: 1000, offlineAfter: 3 }, 0))
    expect(sockets).toHaveLength(2)
    current().open()
    expect(states[states.length - 1]).toBe('connected')
    expect(reconnected).toHaveBeenCalledTimes(1)
    expect(current().last()).toMatchObject({ channel: IPC.connections.list })
    current().receive({ type: 'result', id: current().last().id, result: { ok: true, value: [] } })
    await expect(waiting).resolves.toEqual([])

    current().receive({ type: 'event', channel: IPC_EVENTS.connections.changed, payload: [] })
    expect(events).toEqual([[]])
  })

  it('goes offline after repeated failures, fails waiting calls and keeps retrying', async () => {
    const { api, sockets, states, current } = setup()
    current().open()
    current().drop()
    const waiting = api.connections.list()
    for (let attempt = 0; attempt < 3; attempt++) {
      vi.advanceTimersByTime(1000)
      current().drop() // the new socket fails before opening
    }
    expect(states).toContain('offline')
    await expect(waiting).rejects.toMatchObject({ code: SERVER_ERROR_CODES.disconnected })
    await expect(api.connections.list()).rejects.toMatchObject({
      code: SERVER_ERROR_CODES.disconnected
    })
    const count = sockets.length
    vi.advanceTimersByTime(1000)
    expect(sockets.length).toBe(count + 1)
    current().open()
    expect(states[states.length - 1]).toBe('connected')
  })

  it('ends the session on a sessionEnded frame and stops reconnecting', async () => {
    const { api, sockets, ended, current } = setup()
    current().open()
    const running = api.connections.list()
    current().receive({ type: 'sessionEnded', reason: 'signedOut' })
    expect(ended).toEqual(['signedOut'])
    expect(current().closed).toBe(true)
    await expect(running).rejects.toMatchObject({ code: SERVER_ERROR_CODES.disconnected })
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)
  })

  it('ends the session when a call fails as unauthenticated, and still rejects it', async () => {
    const { api, ended, current } = setup()
    current().open()
    const promise = api.settings.get()
    const error: IpcError = {
      name: 'MongroveIpcError',
      code: AUTH_ERROR_CODES.sessionExpired,
      message: 'x'
    }
    current().receive({ type: 'result', id: 1, result: { ok: false, error } })
    await expect(promise).rejects.toEqual(error)
    expect(ended).toEqual(['expired'])
  })

  it('ends the session on the unauthenticated close code', () => {
    const { ended, current } = setup()
    current().open()
    current().drop(CLOSE_CODE_UNAUTHENTICATED)
    expect(ended).toEqual(['expired'])
  })

  it('asks whether the session is gone after a failed reconnect', async () => {
    const checkSessionGone = vi.fn(() => Promise.resolve(true))
    const { ended, current } = setup({ checkSessionGone })
    current().open()
    current().drop()
    vi.advanceTimersByTime(1000)
    current().drop()
    await vi.waitFor(() => expect(ended).toEqual(['expired']))
    expect(checkSessionGone).toHaveBeenCalledTimes(1)
  })

  it('opens a browser tab for windows.open and resolves openFile with null', async () => {
    const openWindow = vi.fn()
    const { api } = createWebApi({
      url: 'ws://x/api/ws',
      createSocket: (url) => new FakeSocket(url),
      openWindow
    })
    await api.windows.open({ tabs: [] })
    expect(openWindow).toHaveBeenCalledTimes(1)
    await expect(api.dialog.openFile({ kind: 'pem' })).resolves.toBeNull()
  })
})

describe('helpers', () => {
  it('builds the same-origin socket URL', () => {
    expect(serverSocketUrl({ protocol: 'https:', host: 'db.example:8443' })).toBe(
      'wss://db.example:8443/api/ws'
    )
    expect(serverSocketUrl({ protocol: 'http:', host: 'localhost:8080' }, 'k 1')).toBe(
      'ws://localhost:8080/api/ws?window=k%201'
    )
  })

  it('builds the sign-in URL with the current path to come back to', () => {
    expect(loginUrl({ pathname: '/', search: '?a=1', hash: '#x' })).toBe(
      '/auth/login?returnTo=%2F%3Fa%3D1%23x'
    )
  })

  it('grows the backoff exponentially with jitter and a cap', () => {
    expect(backoffDelay(0, DEFAULT_BACKOFF, 0)).toBe(250)
    expect(backoffDelay(0, DEFAULT_BACKOFF, 0.999)).toBeLessThanOrEqual(500)
    expect(backoffDelay(3, DEFAULT_BACKOFF, 1)).toBe(4000)
    expect(backoffDelay(20, DEFAULT_BACKOFF, 1)).toBe(DEFAULT_BACKOFF.maxMs)
  })
})
