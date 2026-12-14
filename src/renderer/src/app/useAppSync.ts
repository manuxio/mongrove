import { useEffect } from 'react'
import { useConnectionsStore } from '../features/connections/store'
import { useWorkspaceTint } from '../features/environment/useWorkspaceTint'
import { startExplorerConnectionSync } from '../features/explorer/store'
import { useQueryStore } from '../features/query/store'
import { startTabsConnectionSync, useTabsStore } from '../features/tabs/store'
import { useTabShortcuts } from '../features/tabs/useTabShortcuts'

/**
 * Window-level wiring: loads connections, keeps tabs / tree / per-tab query state in step
 * with connection changes, applies the workspace tint and the tab shortcuts.
 */
export function useAppSync(): void {
  useEffect(() => {
    useConnectionsStore
      .getState()
      .init()
      .catch(() => {
        // The tree stays empty; the connection manager retries when opened.
      })
    const stopTabs = startTabsConnectionSync()
    const stopExplorer = startExplorerConnectionSync()
    // Per-tab query state is dropped when its tab closes.
    const stopQuery = useTabsStore.subscribe((state, previous) => {
      if (state.tabs === previous.tabs) return
      const open = new Set(state.tabs.map((tab) => tab.id))
      for (const tab of previous.tabs) {
        if (!open.has(tab.id)) useQueryStore.getState().removeTab(tab.id)
      }
    })
    return () => {
      stopTabs()
      stopExplorer()
      stopQuery()
    }
  }, [])

  useWorkspaceTint()
  useTabShortcuts()
}
