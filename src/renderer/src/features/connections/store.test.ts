import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionStatus } from '@shared/types/connection'
import { onConnectedHere, useConnectionsStore } from './store'

const LOST: ConnectionStatus = {
  connectionId: 'c1',
  state: 'connected',
  lostSince: '2026-12-16T10:00:00.000Z'
}

function stubReconnect(result: () => Promise<ConnectionStatus>): ReturnType<typeof vi.fn> {
  const reconnect = vi.fn(result)
  vi.stubGlobal('window', { api: { connections: { reconnect } } })
  return reconnect
}

beforeEach(() => {
  useConnectionsStore.setState({ statuses: {}, openOrder: [] })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('connections store: reconnect (features/error-states.md)', () => {
  it('keeps a lost connection open while it checks it, then applies the answer', async () => {
    useConnectionsStore.setState({ statuses: { c1: LOST }, openOrder: ['c1'] })
    const reconnect = stubReconnect(() =>
      Promise.resolve({ connectionId: 'c1', state: 'connected' })
    )
    const connected = vi.fn()
    const stop = onConnectedHere(connected)

    const done = useConnectionsStore.getState().reconnect('c1')
    // Never "connecting": the tabs and the tree row stay as they are.
    expect(useConnectionsStore.getState().statuses['c1']).toEqual(LOST)
    await done
    stop()

    expect(reconnect).toHaveBeenCalledWith('c1')
    expect(useConnectionsStore.getState().statuses['c1']).toEqual({
      connectionId: 'c1',
      state: 'connected'
    })
    expect(useConnectionsStore.getState().openOrder).toEqual(['c1'])
    // Not a new connection: no "restore tabs?" offer.
    expect(connected).not.toHaveBeenCalled()
  })

  it('opens a failed connection again and offers its tabs like connect', async () => {
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'error', error: { code: 'x', message: '' } } }
    })
    let resolve: (status: ConnectionStatus) => void = () => undefined
    stubReconnect(() => new Promise((r) => (resolve = r)))
    const connected = vi.fn()
    const stop = onConnectedHere(connected)

    const done = useConnectionsStore.getState().reconnect('c1')
    expect(useConnectionsStore.getState().statuses['c1']?.state).toBe('connecting')
    resolve({ connectionId: 'c1', state: 'connected' })
    await done
    stop()

    expect(useConnectionsStore.getState().statuses['c1']?.state).toBe('connected')
    expect(connected).toHaveBeenCalledWith('c1')
  })

  it('records a failure of a failed connection as an error status', async () => {
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'error', error: { code: 'x', message: '' } } }
    })
    stubReconnect(() => Promise.reject(new Error('boom')))
    await useConnectionsStore.getState().reconnect('c1')
    expect(useConnectionsStore.getState().statuses['c1']?.state).toBe('error')
  })
})
