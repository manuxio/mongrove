import { create } from 'zustand'
import type { McpGrantInfo, McpStatus, McpTokenInfo } from '@shared/types/mcp'
import { credentialRows, type CredentialRow } from './admin-logic'

type LoadState = 'idle' | 'loading' | 'ready' | 'error'

interface McpState {
  /** The MCP switch and endpoint (user menu › MCP and Administration › MCP). */
  status: McpStatus | null
  statusError: unknown
  /** The caller's own tokens and OAuth grants. */
  tokens: McpTokenInfo[]
  grants: McpGrantInfo[]
  userState: LoadState
  userError: unknown
  /** Administration: every token and grant (null until loaded). */
  credentials: CredentialRow[] | null
  credentialsError: unknown
  loadStatus: () => Promise<void>
  loadUser: () => Promise<void>
  loadCredentials: () => Promise<void>
  /** Admins: turns the MCP server on or off; rethrows on failure. */
  setEnabled: (enabled: boolean) => Promise<void>
}

/** MCP data of the current user and, for admins, of everybody (server mode). */
export const useMcpStore = create<McpState>()((set) => ({
  status: null,
  statusError: null,
  tokens: [],
  grants: [],
  userState: 'idle',
  userError: null,
  credentials: null,
  credentialsError: null,

  async loadStatus() {
    try {
      set({ status: await window.api.mcp.status(), statusError: null })
    } catch (error) {
      set({ statusError: error })
    }
  },

  async loadUser() {
    set((state) => (state.userState === 'ready' ? {} : { userState: 'loading' }))
    try {
      const [status, tokens, grants] = await Promise.all([
        window.api.mcp.status(),
        window.api.mcp.listTokens(),
        window.api.mcp.listGrants()
      ])
      set({ status, tokens, grants, userState: 'ready', userError: null, statusError: null })
    } catch (error) {
      // A failed refresh keeps what is shown; a failed first load shows the error.
      set((state) => ({
        userError: error,
        userState: state.userState === 'ready' ? 'ready' : 'error'
      }))
    }
  },

  async loadCredentials() {
    try {
      const overview = await window.api.mcp.listAllCredentials()
      set({ credentials: credentialRows(overview), credentialsError: null })
    } catch (error) {
      set({ credentialsError: error })
    }
  },

  async setEnabled(enabled) {
    set({ status: await window.api.mcp.setEnabled(enabled) })
  }
}))
