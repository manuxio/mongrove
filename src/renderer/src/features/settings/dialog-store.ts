import { create } from 'zustand'

export const SETTINGS_SECTIONS = ['appearance', 'queries', 'connections', 'shell', 'about'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

interface SettingsDialogState {
  isOpen: boolean
  section: SettingsSection
  /** Opens the Settings window, on `section` if given (else on the last one shown). */
  open: (section?: SettingsSection) => void
  close: () => void
  setSection: (section: SettingsSection) => void
}

/** Open state of the Settings window; the app menu and shortcuts call `open()`. */
export const useSettingsDialog = create<SettingsDialogState>((set) => ({
  isOpen: false,
  section: 'appearance',
  open: (section) => set((state) => ({ isOpen: true, section: section ?? state.section })),
  close: () => set({ isOpen: false }),
  setSection: (section) => set({ section })
}))
