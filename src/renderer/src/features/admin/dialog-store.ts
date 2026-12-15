import { create } from 'zustand'

export const ADMIN_SECTIONS = ['access', 'groups', 'connections', 'mcp'] as const
export type AdminSection = (typeof ADMIN_SECTIONS)[number]

interface AdminDialogState {
  isOpen: boolean
  section: AdminSection
  open: (section?: AdminSection) => void
  close: () => void
  setSection: (section: AdminSection) => void
}

/** Open state of the Administration page (server mode, admins). */
export const useAdminDialog = create<AdminDialogState>()((set) => ({
  isOpen: false,
  section: 'access',
  open: (section) => set((state) => ({ isOpen: true, section: section ?? state.section })),
  close: () => set({ isOpen: false }),
  setSection: (section) => set({ section })
}))
