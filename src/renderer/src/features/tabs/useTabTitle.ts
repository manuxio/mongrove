import { useTranslation } from 'react-i18next'
import { useSavedConnection } from '../connections/store'
import type { Tab } from './types'

/**
 * The title of a tab ("orders", "Indexes: orders", "SmartShell: Orders Prod") and its
 * tooltip (`connection › database › collection`).
 */
export function useTabTitle(tab: Tab): { title: string; tooltip: string } {
  const { t } = useTranslation(['tabs', 'indexes', 'aggregation', 'shell', 'serverStatus'])
  const connection = useSavedConnection(tab.connectionId)?.config.name ?? ''
  if (tab.kind === 'shell') {
    return {
      title: t('shell:tabTitle', { connection }),
      tooltip: t('tabs:tooltipShell', { connection, database: tab.database })
    }
  }
  if (tab.kind === 'serverStatus') {
    return {
      title: t('serverStatus:tabTitle', { connection }),
      tooltip: t('serverStatus:tabTooltip', { connection })
    }
  }
  if (tab.kind === 'profiler') {
    return {
      title: t('serverStatus:profiler.tabTitle', { database: tab.database }),
      tooltip: t('serverStatus:profiler.tabTooltip', { connection, database: tab.database })
    }
  }
  const tooltip = t('tabs:tooltip', {
    connection,
    database: tab.database,
    collection: tab.collection
  })
  switch (tab.kind) {
    case 'indexes':
      return { title: t('indexes:tabTitle', { collection: tab.collection }), tooltip }
    case 'aggregation':
      return { title: t('aggregation:tabTitle', { collection: tab.collection }), tooltip }
    default:
      return { title: tab.collection, tooltip }
  }
}
