import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import type { TreeNode } from '../explorer/tree-model'
import { useTabsStore } from '../tabs/store'

/**
 * Tree context menu entries: *Server status* on a connection and on its *Server status*
 * node (features/server-status.md), *Profiler and slow queries* on a database
 * (features/profiler.md).
 */
export function ServerStatusMenuItems({ node }: { node: TreeNode }): React.JSX.Element | null {
  const { t } = useTranslation('serverStatus')
  if ((node.kind === 'connection' && node.connected) || node.kind === 'serverStatus') {
    const { connectionId } = node
    return (
      <ContextMenu.Item
        className={MENU_ITEM}
        onSelect={() => useTabsStore.getState().openServerStatusTab(connectionId)}
      >
        {t('menu.open')}
      </ContextMenu.Item>
    )
  }
  if (node.kind === 'database') {
    const { connectionId, database } = node
    return (
      <ContextMenu.Item
        className={MENU_ITEM}
        onSelect={() => useTabsStore.getState().openProfilerTab({ connectionId, database })}
      >
        {t('menu.profiler')}
      </ContextMenu.Item>
    )
  }
  return null
}
