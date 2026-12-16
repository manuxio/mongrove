import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import type { TreeNode } from '../explorer/tree-model'
import { useTabsStore } from '../tabs/store'
import { ALL_DATABASES } from '../tabs/types'

/**
 * Opens the Users and roles tab (features/users-and-roles.md) for a tree node: the
 * *Users and roles* node and a connection list every database, a database only its own.
 * Returns false for nodes without users.
 */
export function openUsers(node: TreeNode): boolean {
  const open = useTabsStore.getState().openUsersTab
  if (node.kind === 'users' || (node.kind === 'connection' && node.connected)) {
    open({ connectionId: node.connectionId, database: ALL_DATABASES })
    return true
  }
  if (node.kind === 'database') {
    open({ connectionId: node.connectionId, database: node.database })
    return true
  }
  return false
}

/** *Users and roles* in the tree's context menu (connection, database, the node itself). */
export function UsersMenuItem({ node }: { node: TreeNode }): React.JSX.Element | null {
  const { t } = useTranslation('users')
  const available =
    node.kind === 'users' ||
    node.kind === 'database' ||
    (node.kind === 'connection' && node.connected)
  if (!available) return null
  return (
    <ContextMenu.Item className={MENU_ITEM} onSelect={() => openUsers(node)}>
      {node.kind === 'users' ? t('menu.open') : t('menu.openHere')}
    </ContextMenu.Item>
  )
}
