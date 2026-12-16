import { create } from 'zustand'
import type { Settings, SettingsPatch } from '@shared/types/settings'
import { settingsBridge } from './settings-api'

interface SettingsStoreState {
  /** Current settings; `undefined` until loaded from main. */
  settings: Settings | undefined
  /** Loads the settings once and follows changes made anywhere (other windows included). */
  ensureLoaded: () => void
  /**
   * Saves a patch immediately (nested groups merged field by field) and applies it locally
   * at once; main confirms the saved value through `settings:changed`.
   */
  update: (patch: SettingsPatch) => void
}

let syncing = false

/** Renderer copy of the user settings, shared by the Settings window and other features. */
export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: undefined,

  ensureLoaded: () => {
    if (syncing) return
    syncing = true
    const api = settingsBridge().settings
    // Lives as long as the window: settings are window-wide state.
    api.onChanged((settings) => set({ settings }))
    api
      .get()
      .then((settings) => {
        // A change notified meanwhile is newer than this read.
        if (!get().settings) set({ settings })
      })
      .catch(() => {
        syncing = false
      })
  },

  update: (patch) => {
    const current = get().settings
    if (!current) return
    const next: Settings = {
      ...current,
      ...patch,
      query: { ...current.query, ...patch.query },
      reconnect: { ...current.reconnect, ...patch.reconnect },
      shell: { ...current.shell, ...patch.shell },
      updates: { ...current.updates, ...patch.updates }
    }
    set({ settings: next })
    // Main merges nested groups field by field, so the patch is sent as it is.
    settingsBridge()
      .settings.set(patch)
      .then((saved) => set({ settings: saved }))
      .catch(() => {
        // Saving failed: go back to what main holds.
        void settingsBridge()
          .settings.get()
          .then((settings) => set({ settings }))
          .catch(() => undefined)
      })
  }
}))
