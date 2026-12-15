import { create } from 'zustand'
import type { McpConfirmRequest } from '@shared/types/mcp'
import { enqueueRequest, removeRequest } from './confirm-logic'

interface McpConfirmState {
  /** Pending write confirmations; the first one is shown. */
  queue: McpConfirmRequest[]
  add: (request: McpConfirmRequest) => void
  remove: (id: string) => void
}

export const useMcpConfirmStore = create<McpConfirmState>()((set) => ({
  queue: [],
  add: (request) => set((state) => ({ queue: enqueueRequest(state.queue, request) })),
  remove: (id) => set((state) => ({ queue: removeRequest(state.queue, id) }))
}))
