import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedConnection } from '@shared/types/connection'
import { useAppMode } from '@renderer/platform/mode'
import { useConnectionsStore } from '../connections/store'
import { isLostAccess, startTabsConnectionSync, useTabsStore } from './store'

function saved(id: string): SavedConnection {
  return {
    config: { id, name: id, hosts: [], appearance: { readOnlyByDefault: false } },
    secrets: {},
    access: 'read'
  } as unknown as SavedConnection
}

let stop: () => void = () => undefined
const onClosing = vi.fn()

beforeEach(() => {
  useAppMode.setState({ mode: 'server', user: { sub: 'bob', name: 'Bob', isAdmin: false } })
  useConnectionsStore.setState({
    saved: [saved('c1')],
    statuses: { c1: { connectionId: 'c1', state: 'connected' } },
    loaded: true
  })
  useTabsStore.setState({ tabs: [], activeTabId: null })
  useTabsStore
    .getState()
    .openQueryTab({ connectionId: 'c1', database: 'shop', collection: 'orders' })
  onClosing.mockReset()
  stop = startTabsConnectionSync(onClosing)
})

afterEach(() => {
  stop()
  useAppMode.setState({ mode: 'desktop', user: null })
})

describe('tabs of a connection whose access is revoked (server mode)', () => {
  it('stay open, are not remembered, and show the lost-access state', () => {
    // The server marks the disconnect; the list may still include the connection.
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'disconnected', reason: 'accessRevoked' } }
    })
    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(onClosing).not.toHaveBeenCalled()
    expect(isLostAccess(useConnectionsStore.getState(), 'c1')).toBe(true)
  })

  it('stay open when the new list (without the connection) came first', () => {
    useConnectionsStore.setState({ saved: [] })
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'disconnected' } }
    })
    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(onClosing).not.toHaveBeenCalled()
  })

  it('a plain disconnect still closes and remembers the tabs', () => {
    useConnectionsStore.setState({
      statuses: { c1: { connectionId: 'c1', state: 'disconnected' } }
    })
    expect(useTabsStore.getState().tabs).toHaveLength(0)
    expect(onClosing).toHaveBeenCalledTimes(1)
    expect(isLostAccess(useConnectionsStore.getState(), 'c1')).toBe(false)
  })

  it('never applies in the desktop app', () => {
    useAppMode.setState({ mode: 'desktop', user: null })
    expect(
      isLostAccess(
        {
          saved: [],
          statuses: { c1: { connectionId: 'c1', state: 'disconnected', reason: 'accessRevoked' } }
        },
        'c1'
      )
    ).toBe(false)
  })
})
