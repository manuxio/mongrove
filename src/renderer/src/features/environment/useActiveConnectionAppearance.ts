import { useMemo } from 'react'
import type { AppearanceConfig, SavedConnection } from '@shared/types/connection'
import { useSavedConnection } from '../connections/store'
import { useActiveTab } from '../tabs/store'
import type { Tab } from '../tabs/types'

export interface ActiveConnectionAppearance {
  tab: Tab
  connection: SavedConnection
  appearance: AppearanceConfig
}

/**
 * The active tab of this window with its connection and appearance (§13), or null when no
 * tab is open or its connection no longer exists. Tint and warning bar follow it (§22).
 */
export function useActiveConnectionAppearance(): ActiveConnectionAppearance | null {
  const tab = useActiveTab()
  const connection = useSavedConnection(tab?.connectionId)
  return useMemo(
    () =>
      tab && connection ? { tab, connection, appearance: connection.config.appearance } : null,
    [tab, connection]
  )
}
