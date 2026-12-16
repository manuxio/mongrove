import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { useAdminAccess } from '../database-admin/access'
import type { TreeNode } from '../explorer/tree-model'
import { useImportExportDialog } from './dialog-store'

/** The node's connection, database and collection, for the nodes that offer import / export. */
function targetOf(
  node: TreeNode
): { connectionId: string; database?: string; collection?: string; view: boolean } | null {
  switch (node.kind) {
    case 'connection':
      return node.connected ? { connectionId: node.connectionId, view: false } : null
    case 'database':
      return { connectionId: node.connectionId, database: node.database, view: false }
    case 'collection':
      return node.system ? null : { ...node.ref, view: node.collectionType === 'view' }
    default:
      return null
  }
}

/**
 * *Export…* and *Import…* in the side tree's context menu (features/import-export.md).
 * Import follows the connection's database-changes lock; views cannot be imported into.
 */
export function ImportExportMenuItems({ node }: { node: TreeNode }): React.JSX.Element | null {
  const target = targetOf(node)
  if (!target) return null
  return <Items target={target} />
}

function Items({
  target
}: {
  target: NonNullable<ReturnType<typeof targetOf>>
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const access = useAdminAccess(target.connectionId)
  const { view, ...init } = target
  const { openExport, openImport } = useImportExportDialog.getState()
  return (
    <>
      <ContextMenu.Separator className={MENU_SEPARATOR} />
      <ContextMenu.Item
        className={MENU_ITEM}
        onSelect={() => openExport({ origin: 'tree', ...init })}
      >
        {t('menu.export')}
      </ContextMenu.Item>
      {!view && (
        <ContextMenu.Item
          className={MENU_ITEM}
          disabled={access !== 'unlocked'}
          title={access === 'unlocked' ? undefined : t('menu.importLocked')}
          onSelect={() => openImport(init)}
        >
          {t('menu.import')}
        </ContextMenu.Item>
      )}
    </>
  )
}
