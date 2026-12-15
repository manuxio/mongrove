import { create } from 'zustand'

interface McpDialogState {
  isOpen: boolean
  open: () => void
  close: () => void
}

/** Open state of user menu › MCP (server mode). */
export const useMcpDialog = create<McpDialogState>()((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false })
}))
