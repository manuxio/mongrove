import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { ConnectionStatus, SavedConnection } from '@shared/types/connection'
import { IPC_ERROR_CODES, isIpcError } from '@shared/types/ipc'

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
  /** Never rejects: a failure is recorded as an `error` status (see `statuses[id].error`). */
  connect: (id: string) => Promise<void>
  disconnect: (id: string) => Promise<void>
  /** Applies a saved connection returned by main (save/duplicate) before the event arrives. */
  upsertSaved: (connection: SavedConnection) => void
  removeSaved: (id: string) => void
  managerOpen: boolean
  openManager: () => void
  closeManager: () => void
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
      api.onChanged((saved) => set({ saved, loaded: true }))
      api.onStatus((status) => set((state) => withStatus(state, status)))
      const [saved, statuses] = await Promise.all([api.list(), api.statuses()])
      set((state) => {
        let next = { statuses: state.statuses, openOrder: state.openOrder }
        for (const status of statuses) {
          // Events received during the load are newer: keep them.
          if (!state.statuses[status.connectionId]) next = withStatus(next, status)
        }
        return { saved, loaded: true, ...next }
      })
    })().catch((error: unknown) => {
      initPromise = null
      throw error
    })
    return initPromise
  },

  connect: async (id) => {
    const current = get().statuses[id]
    if (isOpenState(current)) return
    set((state) => withStatus(state, { connectionId: id, state: 'connecting' }))
    try {
      const status = await window.api.connections.connect(id)
      set((state) => withStatus(state, status))
    } catch (error) {
      set((state) => withStatus(state, errorStatus(id, error)))
    }
  },

  disconnect: async (id) => {
    try {
      await window.api.connections.disconnect(id)
    } finally {
      set((state) => withStatus(state, { connectionId: id, state: 'disconnected' }))
    }
  },

  upsertSaved: (connection) => {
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
