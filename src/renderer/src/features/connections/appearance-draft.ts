import { create } from 'zustand'
import type { AppearanceConfig, SavedConnection } from '@shared/types/connection'
import { useConnectionsStore } from './store'

/** Field-by-field equality of two appearances (they only hold primitives and flat groups). */
export function appearanceEqual(a: AppearanceConfig, b: AppearanceConfig): boolean {
  return (
    a.environment === b.environment &&
    a.color === b.color &&
    a.workspaceColor.style === b.workspaceColor.style &&
    a.workspaceColor.strength === b.workspaceColor.strength &&
    a.warningBar.enabled === b.warningBar.enabled &&
    a.warningBar.title === b.warningBar.title &&
    a.warningBar.message === b.warningBar.message &&
    a.warningBarColor === b.warningBarColor &&
    a.readOnlyByDefault === b.readOnlyByDefault &&
    a.typedConfirmation === b.typedConfirmation
  )
}

/** A patch of the appearance; `workspaceColor` and `warningBar` are merged field by field. */
export type AppearancePatch = Partial<
  Omit<AppearanceConfig, 'workspaceColor' | 'warningBar'> & {
    workspaceColor: Partial<AppearanceConfig['workspaceColor']>
    warningBar: Partial<AppearanceConfig['warningBar']>
  }
>

export function applyAppearancePatch(
  current: AppearanceConfig,
  patch: AppearancePatch
): AppearanceConfig {
  return {
    ...current,
    ...patch,
    workspaceColor: { ...current.workspaceColor, ...patch.workspaceColor },
    warningBar: { ...current.warningBar, ...patch.warningBar }
  }
}

interface AppearanceDraftState {
  /** Connection the draft belongs to; null when no connection is shown. */
  connectionId: string | null
  /** The saved appearance the draft started from. */
  base: AppearanceConfig | null
  draft: AppearanceConfig | null
  saving: boolean
  /** Error of the last save (an IPC error or anything thrown), kept with the draft. */
  error: unknown
  /**
   * Starts a draft from the saved connection. Does nothing while a draft of the same
   * connection has unsaved changes (an outside change does not overwrite the user's work).
   */
  load: (connection: SavedConnection) => void
  update: (patch: AppearancePatch) => void
  /** Back to the saved values. */
  discard: () => void
  /**
   * Saves the draft (same path as the edit dialog) and returns true; on error keeps the
   * draft, stores the error and returns false.
   */
  save: () => Promise<boolean>
  clear: () => void
}

/** Whether the draft differs from what is saved. */
export function isDraftDirty(state: Pick<AppearanceDraftState, 'base' | 'draft'>): boolean {
  return state.base !== null && state.draft !== null && !appearanceEqual(state.base, state.draft)
}

/**
 * The connection manager's "Safety and appearance" panel edits this draft: nothing is saved
 * (and the workspace does not change) until Save.
 */
export const useAppearanceDraft = create<AppearanceDraftState>((set, get) => ({
  connectionId: null,
  base: null,
  draft: null,
  saving: false,
  error: null,

  load: (connection) => {
    const state = get()
    const { id, appearance } = connection.config
    if (state.connectionId === id && isDraftDirty(state)) return
    if (state.connectionId === id && state.base && appearanceEqual(state.base, appearance)) return
    set({ connectionId: id, base: appearance, draft: appearance, error: null, saving: false })
  },

  update: (patch) => {
    const { draft } = get()
    if (draft) set({ draft: applyAppearancePatch(draft, patch) })
  },

  discard: () => set((state) => ({ draft: state.base, error: null })),

  save: async () => {
    const { connectionId, draft } = get()
    if (!connectionId || !draft) return true
    const store = useConnectionsStore.getState()
    const saved = store.saved.find((c) => c.config.id === connectionId)
    if (!saved) return false
    set({ saving: true, error: null })
    try {
      const result = await window.api.connections.save({
        config: { ...saved.config, appearance: draft },
        secrets: {}
      })
      useConnectionsStore.getState().upsertSaved(result)
      // Unless the user kept editing while saving, the draft now matches what is saved.
      set((state) => ({
        saving: false,
        base: result.config.appearance,
        draft:
          state.draft && appearanceEqual(state.draft, draft)
            ? result.config.appearance
            : state.draft
      }))
      return true
    } catch (error) {
      set({ saving: false, error })
      return false
    }
  },

  clear: () => set({ connectionId: null, base: null, draft: null, saving: false, error: null })
}))
