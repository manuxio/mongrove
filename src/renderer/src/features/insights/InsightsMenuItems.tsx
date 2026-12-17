import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import type { TreeNode } from '../explorer/tree-model'
import { useTabsStore } from '../tabs/store'

/**
 * Tree context menu entries: *Statistics* on a database and on a collection
 * (features/database-statistics.md), *Analyze schema* on a collection
 * (features/schema-analysis.md). Both only open a tab.
 */
export function InsightsMenuItems({ node }: { node: TreeNode }): React.JSX.Element | null {
  const { t } = useTranslation('insights')
  if (node.kind === 'database') {
    const { connectionId, database } = node
    return (
      <ContextMenu.Item
        className={MENU_ITEM}
        onSelect={() => useTabsStore.getState().openDatabaseStatsTab({ connectionId, database })}
      >
        {t('menu.statistics')}
      </ContextMenu.Item>
    )
  }
  if (node.kind === 'collection') {
    const ref = node.ref
    return (
      <>
        <ContextMenu.Item
          className={MENU_ITEM}
          onSelect={() => useTabsStore.getState().openCollectionStatsTab(ref)}
        >
          {t('menu.statistics')}
        </ContextMenu.Item>
        <ContextMenu.Item
          className={MENU_ITEM}
          onSelect={() => useTabsStore.getState().openSchemaTab(ref)}
        >
          {t('menu.schema')}
        </ContextMenu.Item>
      </>
    )
  }
  return null
}
