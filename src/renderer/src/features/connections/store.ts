import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { ConnectionStatus, SavedConnection } from '@shared/types/connection'
import { normalizeSavedConnection } from '@shared/connections/appearance'
import { IPC_ERROR_CODES, isIpcError } from '@shared/types/ipc'
import { hostKeyOf } from '@shared/types/ssh-host-keys'
import { requestHostKeyTrust } from './host-keys/host-key-prompt'

export interface ConnectionsState {
  /** Saved connections, in the order main returns them. */
  saved: SavedConnection[]
  /** Live status per connection id (missing = disconnected). */
  statuses: Record<string, ConnectionStatus>
  /** Ids of connected/connecting connections, in the order they were opened. */
  openOrder: string[]
  loaded: boolean
  /** Idempotent: loads the list and statuses and subscribes to main's events. */
  init: () => Promise<void>
  /**
   * Loads the list and statuses again (server mode: access changed, or the socket
   * reconnected and events may have been missed). Statuses of connections no longer listed
   * are kept, so their tabs stay (and show that access was lost) instead of closing.
   */
  reload: () => Promise<void>
  /** Never rejects: a failure is recorded as an `error` status (see `statuses[id].error`). */
  /** Opens a connection. Listeners of `onConnectedHere` are told unless `silent`. */
  connect: (id: string, options?: ConnectOptions) => Promise<void>
  disconnect: (id: string) => Promise<void>
  /**
   * "Reconnect now" on a lost or failed connection (features/error-states.md): its tabs stay
   * open. A failed connection that opens again is offered its remembered tabs as `connect`
   * does. Never rejects.
   */
  reconnect: (id: string) => Promise<void>
  /** Applies a saved connection returned by main (save/duplicate) before the event arrives. */
  upsertSaved: (connection: SavedConnection) => void
  removeSaved: (id: string) => void
  managerOpen: boolean
  openManager: () => void
  closeManager: () => void
}

export interface ConnectOptions {
  /** Session restore: do not notify `onConnectedHere` listeners (no "restore tabs?" offer). */
  silent?: boolean
}

type ConnectedListener = (connectionId: string) => void
const connectedListeners = new Set<ConnectedListener>()

/**
 * Called when a connection opened by THIS window's `connect` (not a status event from
 * another window) becomes connected. Returns the function that removes the listener.
 */
export function onConnectedHere(listener: ConnectedListener): () => void {
  connectedListeners.add(listener)
  return () => {
    connectedListeners.delete(listener)
  }
}

function isOpenState(status: ConnectionStatus | undefined): boolean {
  return status?.state === 'connected' || status?.state === 'connecting'
}

function withStatus(
  state: Pick<ConnectionsState, 'statuses' | 'openOrder'>,
  status: ConnectionStatus
): Pick<ConnectionsState, 'statuses' | 'openOrder'> {
  const id = status.connectionId
  const statuses = { ...state.statuses, [id]: status }
  const present = state.openOrder.includes(id)
  let openOrder = state.openOrder
  if (isOpenState(status) && !present) openOrder = [...state.openOrder, id]
  else if (!isOpenState(status) && present) openOrder = state.openOrder.filter((x) => x !== id)
  return { statuses, openOrder }
}

function errorStatus(id: string, error: unknown): ConnectionStatus {
  if (isIpcError(error)) {
    return { connectionId: id, state: 'error', error: { code: error.code, message: error.message } }
  }
  return {
    connectionId: id,
    state: 'error',
    error: { code: IPC_ERROR_CODES.internal, message: String(error) }
  }
}

/**
 * Runs a connect attempt; when it fails on an unknown or changed SSH host key, shows the key
 * (features/ssh-host-keys.md): `onPrompt` applies the failed status meanwhile; once the
 * user trusted the key, the attempt runs once more.
 */
async function withHostKeyTrust(
  attempt: () => Promise<ConnectionStatus>,
  onPrompt: (status: ConnectionStatus) => void
): Promise<ConnectionStatus> {
  const status = await attempt()
  const key = hostKeyOf(status.error)
  if (!key) return status
  onPrompt(status)
  if (!(await requestHostKeyTrust(key, 'connect'))) return status
  return attempt()
}

let initPromise: Promise<void> | null = null

export const useConnectionsStore = create<ConnectionsState>()((set, get) => ({
  saved: [],
  statuses: {},
  openOrder: [],
  loaded: false,
  managerOpen: false,

  init: () => {
    initPromise ??= (async () => {
      const api = window.api.connections
      // Subscribe first so that no event is lost while the initial load is in flight.
      api.onChanged((saved) => set({ saved: saved.map(normalizeSavedConnection), loaded: true }))
      api.onStatus((status) => set((state) => withStatus(state, status)))
      const [saved, statuses] = await Promise.all([api.list(), api.statuses()])
      set((state) => {
        let next = { statuses: state.statuses, openOrder: state.openOrder }
        for (const status of statuses) {
          // Events received during the load are newer: keep them.
          if (!state.statuses[status.connectionId]) next = withStatus(next, status)
        }
        return { saved: saved.map(normalizeSavedConnection), loaded: true, ...next }
      })
    })().catch((error: unknown) => {
      initPromise = null
      throw error
    })
    return initPromise
  },

  reload: async () => {
    const api = window.api.connections
    const [saved, statuses] = await Promise.all([api.list(), api.statuses()])
    set((state) => {
      const listed = new Set(saved.map((c) => c.config.id))
      let next = { statuses: state.statuses, openOrder: state.openOrder }
      const reported = new Set(statuses.map((s) => s.connectionId))
      for (const status of statuses) next = withStatus(next, status)
      // A listed connection the server no longer reports is closed.
      for (const [id, status] of Object.entries(next.statuses)) {
        if (listed.has(id) && !reported.has(id) && isOpenState(status)) {
          next = withStatus(next, { connectionId: id, state: 'disconnected' })
        }
      }
      return { saved: saved.map(normalizeSavedConnection), loaded: true, ...next }
    })
  },

  connect: async (id, options) => {
    const current = get().statuses[id]
    if (isOpenState(current)) return
    try {
      const status = await withHostKeyTrust(
        () => {
          set((state) => withStatus(state, { connectionId: id, state: 'connecting' }))
          return window.api.connections.connect(id)
        },
        (failed) => set((state) => withStatus(state, failed))
      )
      set((state) => withStatus(state, status))
      if (status.state === 'connected' && !options?.silent) {
        connectedListeners.forEach((listener) => listener(id))
      }
    } catch (error) {
      set((state) => withStatus(state, errorStatus(id, error)))
    }
  },

  reconnect: async (id) => {
    const current = get().statuses[id]
    if (current?.state === 'connecting') return
    const wasOpen = current?.state === 'connected'
    try {
      const status = await withHostKeyTrust(
        () => {
          if (!wasOpen) set((state) => withStatus(state, { connectionId: id, state: 'connecting' }))
          return window.api.connections.reconnect(id)
        },
        (failed) => set((state) => withStatus(state, failed))
      )
      set((state) => withStatus(state, status))
      if (!wasOpen && status.state === 'connected') {
        connectedListeners.forEach((listener) => listener(id))
      }
    } catch (error) {
      if (!wasOpen) set((state) => withStatus(state, errorStatus(id, error)))
    }
  },

  disconnect: async (id) => {
    try {
      await window.api.connections.disconnect(id)
    } finally {
      set((state) => withStatus(state, { connectionId: id, state: 'disconnected' }))
    }
  },

  upsertSaved: (received) => {
    const connection = normalizeSavedConnection(received)
    set((state) => {
      const index = state.saved.findIndex((c) => c.config.id === connection.config.id)
      if (index === -1) return { saved: [...state.saved, connection] }
      const saved = [...state.saved]
      saved[index] = connection
      return { saved }
    })
  },

  removeSaved: (id) => {
    set((state) => ({ saved: state.saved.filter((c) => c.config.id !== id) }))
  },

  openManager: () => set({ managerOpen: true }),
  closeManager: () => set({ managerOpen: false })
}))

/** The saved connection with this id, or undefined. */
export function useSavedConnection(id: string | null | undefined): SavedConnection | undefined {
  return useConnectionsStore((state) =>
    id ? state.saved.find((c) => c.config.id === id) : undefined
  )
}

/** Saved connections that are connected or connecting, in the order they were opened. */
export function useOpenConnections(): SavedConnection[] {
  return useConnectionsStore(
    useShallow((state) =>
      state.openOrder
        .map((id) => state.saved.find((c) => c.config.id === id))
        .filter((c): c is SavedConnection => c !== undefined)
    )
  )
}
