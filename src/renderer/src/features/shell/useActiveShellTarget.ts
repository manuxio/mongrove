import { useMemo } from 'react'
import type { DatabaseRef } from '@shared/ipc-contract'
import { useCanUseShell } from '../access/hooks'
import { useConnectionsStore } from '../connections/store'
import { useActiveTab } from '../tabs/store'

/**
 * Where "Open SmartShell" (top bar, command palette) opens a shell: the active tab's
 * connection and database. Null without a tab, when its connection is not open, or where
 * the user may not use the SmartShell.
 */
export function useActiveShellTarget(): DatabaseRef | null {
  const allowed = useCanUseShell()
  const tab = useActiveTab()
  const connected = useConnectionsStore(
    (s) => tab !== null && s.statuses[tab.connectionId]?.state === 'connected'
  )
  const connectionId = tab?.connectionId
  const database = tab?.database
  return useMemo(
    () => (allowed && connected && connectionId && database ? { connectionId, database } : null),
    [allowed, connected, connectionId, database]
  )
}
