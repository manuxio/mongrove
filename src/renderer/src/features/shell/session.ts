import { findShellTab, useShellStore } from './store'

/**
 * Ends a tab's shell session (the tab was closed, moved to another window or its connection
 * closed) and drops its state. The worker process stops in main.
 */
export function closeShellSession(tabId: string): void {
  const state = findShellTab(tabId)
  useShellStore.getState().removeTab(tabId)
  const sessionId = state?.session?.id
  if (sessionId) {
    window.api.shell.close(sessionId).catch(() => {
      // Already gone (window closed, connection closed): nothing left to stop.
    })
  }
}
