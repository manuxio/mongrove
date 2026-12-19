import { useEffect } from 'react'
import { isServerMode, loadAppMode } from '../platform/mode'
import { serverSocket } from '../platform/install'
import { useConnectionsStore } from '../features/connections/store'
import { useWorkspaceColor } from '../features/environment/useWorkspaceColor'
import { startExplorerConnectionSync, startExplorerTabSync } from '../features/explorer/store'
import { useQueryStore } from '../features/query/store'
import { useChartStore } from '../features/charts/store'
import { installReconnectOffer, rememberClosingTabs } from '../features/session/reconnect'
import { startSession } from '../features/session/session'
import { startTabsConnectionSync, useTabsStore } from '../features/tabs/store'
import { startTabTransfer } from '../features/tabs/transfer'
import { useTabShortcuts } from '../features/tabs/useTabShortcuts'

/**
 * Window-level wiring: loads connections, keeps tabs / tree / per-tab query state in step
 * with connection changes (the tree also follows the selected tab; remembering the tabs of a disconnected connection and offering them
 * on reconnect), restores and saves the window session, moves tabs between windows,
 * applies the workspace colour and the tab shortcuts.
 */
export function useAppSync(): void {
  useEffect(() => {
    useConnectionsStore
      .getState()
      .init()
      .catch(() => {
        // The tree stays empty; the connection manager retries when opened.
      })
    // Before the session restore, which connects without offering remembered tabs.
    const stopOffer = installReconnectOffer()
    const stopTabs = startTabsConnectionSync(rememberClosingTabs)
    const stopExplorer = startExplorerConnectionSync()
    const stopTreeFollow = startExplorerTabSync()
    // Per-tab query state is dropped when its tab closes.
    const stopQuery = useTabsStore.subscribe((state, previous) => {
      if (state.tabs === previous.tabs) return
      const open = new Set(state.tabs.map((tab) => tab.id))
      for (const tab of previous.tabs) {
        if (!open.has(tab.id)) {
          useQueryStore.getState().removeTab(tab.id)
          // Documents read by the tab's chart (in memory only).
          useChartStore.getState().removeTab(tab.id)
        }
      }
    })
    const stopSession = startSession()
    const stopTransfer = startTabTransfer()
    const stopServer = isServerMode() ? startServerSync() : () => undefined
    return () => {
      stopServer()
      stopSession()
      stopTransfer()
      stopOffer()
      stopTabs()
      stopExplorer()
      stopTreeFollow()
      stopQuery()
    }
  }, [])

  useWorkspaceColor()
  useTabShortcuts()
}

/**
 * Server mode: reloads the user (admin status and groups may have changed) and the
 * connection list when the user's access changes (tabs of a connection no longer listed then
 * show that access was lost), and after the socket reconnects (events sent while it was down
 * were missed).
 */
function startServerSync(): () => void {
  const reload = (): void => {
    void loadAppMode()
    useConnectionsStore
      .getState()
      .reload()
      .catch(() => {
        // Kept as it is; the next change or reconnect tries again.
      })
  }
  const stopAccess = window.api.admin.onAccessChanged(reload)
  const stopReconnected = serverSocket()?.onReconnected(reload) ?? (() => undefined)
  return () => {
    stopAccess()
    stopReconnected()
  }
}
