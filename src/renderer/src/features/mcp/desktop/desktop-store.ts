import { create } from 'zustand'
import type { McpDesktopStatus, McpDesktopUpdate } from '@shared/types/mcp'
import { isServerMode } from '@renderer/platform/mode'

interface McpDesktopState {
  /** null until loaded (and always in server mode). */
  status: McpDesktopStatus | null
  loadError: unknown
  /** Idempotent: loads the status and follows `mcp:desktopChanged`. */
  init: () => void
  /** Saves a change; rethrows on failure (the caller shows it). */
  update: (update: McpDesktopUpdate) => Promise<void>
  rotateToken: () => Promise<void>
  revokeClient: (name: string) => Promise<void>
}

let initialised = false

/** Settings › MCP server of the desktop app (features/mcp-server.md). */
export const useMcpDesktopStore = create<McpDesktopState>()((set) => ({
  status: null,
  loadError: null,

  init() {
    if (initialised || isServerMode()) return
    initialised = true
    window.api.mcp.onDesktopChanged((status) => set({ status, loadError: null }))
    window.api.mcp.desktopStatus().then(
      (status) => set({ status, loadError: null }),
      (error: unknown) => {
        initialised = false
        set({ loadError: error })
      }
    )
  },

  async update(update) {
    set({ status: await window.api.mcp.desktopUpdate(update) })
  },

  async rotateToken() {
    set({ status: await window.api.mcp.rotateToken() })
  },

  async revokeClient(name) {
    set({ status: await window.api.mcp.revokeClient(name) })
  }
}))
