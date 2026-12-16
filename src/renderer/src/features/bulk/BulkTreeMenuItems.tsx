import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { useAdminAccess } from '../database-admin/access'
import type { TreeNode } from '../explorer/tree-model'
import { openBulkForCollection } from './bulk-store'

/**
 * *Update documents…* and *Delete documents…* in the side tree's context menu of a collection
 * (features/bulk-changes.md). Not for views and system collections; disabled, like Import,
 * while the connection's changes are locked.
 */
export function BulkTreeMenuItems({ node }: { node: TreeNode }): React.JSX.Element | null {
  if (node.kind !== 'collection' || node.system || node.collectionType === 'view') return null
  return <Items target={node.ref} />
}

function Items({ target }: { target: CollectionRef }): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const access = useAdminAccess(target.connectionId)
  const locked = access !== 'unlocked'
  const title = locked ? t('menu.treeLocked') : undefined
  return (
    <>
      <ContextMenu.Separator className={MENU_SEPARATOR} />
      <ContextMenu.Item
        className={MENU_ITEM}
        disabled={locked}
        title={title}
        onSelect={() => openBulkForCollection(target, 'update')}
      >
        {t('menu.update')}
      </ContextMenu.Item>
      <ContextMenu.Item
        className={MENU_ITEM}
        disabled={locked}
        title={title}
        onSelect={() => openBulkForCollection(target, 'delete')}
      >
        {t('menu.delete')}
      </ContextMenu.Item>
    </>
  )
}
