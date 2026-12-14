import { useEffect } from 'react'
import { useConnectionsStore } from '../features/connections/store'
import { useWorkspaceColor } from '../features/environment/useWorkspaceColor'
import { startExplorerConnectionSync } from '../features/explorer/store'
import { useQueryStore } from '../features/query/store'
import { installReconnectOffer, rememberClosingTabs } from '../features/session/reconnect'
import { startSession } from '../features/session/session'
import { startTabsConnectionSync, useTabsStore } from '../features/tabs/store'
import { startTabTransfer } from '../features/tabs/transfer'
import { useTabShortcuts } from '../features/tabs/useTabShortcuts'

/**
 * Window-level wiring: loads connections, keeps tabs / tree / per-tab query state in step
 * with connection changes (remembering the tabs of a disconnected connection and offering them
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
    // Per-tab query state is dropped when its tab closes.
    const stopQuery = useTabsStore.subscribe((state, previous) => {
      if (state.tabs === previous.tabs) return
      const open = new Set(state.tabs.map((tab) => tab.id))
      for (const tab of previous.tabs) {
        if (!open.has(tab.id)) useQueryStore.getState().removeTab(tab.id)
      }
    })
    const stopSession = startSession()
    const stopTransfer = startTabTransfer()
    return () => {
      stopSession()
      stopTransfer()
      stopOffer()
      stopTabs()
      stopExplorer()
      stopQuery()
    }
  }, [])

  useWorkspaceColor()
  useTabShortcuts()
}
