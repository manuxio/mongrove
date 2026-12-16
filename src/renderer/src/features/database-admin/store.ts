import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import { useConnectionsStore } from '../connections/store'
import { disconnectedConnections } from '../tabs/tabs-logic'

/** The dialog the tree's context menu opened (features/database-management.md). */
export type AdminDialog =
  | { kind: 'createDatabase'; connectionId: string }
  | { kind: 'createCollection'; connectionId: string; database: string }
  | { kind: 'dropDatabase'; connectionId: string; database: string }
  | { kind: 'dropCollection'; ref: CollectionRef; view: boolean }
  | { kind: 'renameCollection'; ref: CollectionRef }
  | { kind: 'validation'; ref: CollectionRef }
  | { kind: 'unlock'; connectionId: string }

interface DatabaseAdminState {
  dialog: AdminDialog | null
  /**
   * Connections opened read-only by default whose database changes were unlocked from the
   * tree. In memory only; forgotten when the connection closes.
   */
  unlocked: Record<string, true>
  open: (dialog: AdminDialog) => void
  close: () => void
  setUnlocked: (connectionId: string, unlocked: boolean) => void
}

export const useDatabaseAdminStore = create<DatabaseAdminState>()((set) => ({
  dialog: null,
  unlocked: {},
  open(dialog) {
    set({ dialog })
  },
  close() {
    set({ dialog: null })
  },
  setUnlocked(connectionId, unlocked) {
    set((s) => {
      const next = { ...s.unlocked }
      if (unlocked) next[connectionId] = true
      else delete next[connectionId]
      return { unlocked: next }
    })
  }
}))

// The unlock lasts while the connection is open: a reconnect starts locked again.
let previousStatuses = useConnectionsStore.getState().statuses
useConnectionsStore.subscribe((state) => {
  if (state.statuses === previousStatuses) return
  const closed = disconnectedConnections(previousStatuses, state.statuses)
  previousStatuses = state.statuses
  const { unlocked, setUnlocked } = useDatabaseAdminStore.getState()
  for (const id of closed) if (unlocked[id]) setUnlocked(id, false)
})
