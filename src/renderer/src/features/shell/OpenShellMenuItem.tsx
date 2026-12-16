import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM } from '@renderer/components/ui/menu'
import { useCanUseShell } from '../access/hooks'
import type { TreeNode } from '../explorer/tree-model'
import { DEFAULT_SHELL_DATABASE, openShell, openShellOnCollection } from './open'

/**
 * "Open SmartShell here" in the tree's context menu, on a connection (shell on `test`, as in
 * mongosh), a database, or a collection (the editor holds a find on it). Hidden where the
 * user may not use the SmartShell (server mode, non-admins).
 */
export function OpenShellMenuItem({ node }: { node: TreeNode }): React.JSX.Element | null {
  const { t } = useTranslation('shell')
  const allowed = useCanUseShell()
  if (!allowed) return null

  let open: (() => void) | null = null
  if (node.kind === 'connection' && node.connected) {
    const { connectionId } = node
    open = () => openShell({ connectionId, database: DEFAULT_SHELL_DATABASE })
  } else if (node.kind === 'database') {
    const { connectionId, database } = node
    open = () => openShell({ connectionId, database })
  } else if (node.kind === 'collection') {
    const { ref } = node
    open = () => openShellOnCollection(ref)
  }
  if (!open) return null
  return (
    <ContextMenu.Item className={MENU_ITEM} onSelect={open}>
      {t('menu.openHere')}
    </ContextMenu.Item>
  )
}
