import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM, MENU_LABEL, MENU_SEPARATOR } from '../../components/ui/menu'
import type { TreeNode } from '../explorer/tree-model'
import { useSavedConnection } from '../connections/store'
import { useAdminAccess } from './access'
import { useDatabaseAdminStore, type AdminDialog } from './store'

function connectionOf(node: TreeNode): string | null {
  switch (node.kind) {
    case 'connection':
    case 'database':
    case 'group':
      return node.connectionId
    case 'collection':
      return node.ref.connectionId
    default:
      return null
  }
}

/**
 * Items of the side tree's context menu that create, rename and drop databases and
 * collections (features/database-management.md). Renders nothing for other nodes.
 */
export function DatabaseAdminMenuItems({ node }: { node: TreeNode }): React.JSX.Element | null {
  const connectionId = connectionOf(node)
  if (connectionId === null) return null
  if (node.kind === 'group' && node.group !== 'collections') return null
  if (node.kind === 'collection' && node.system) return null
  if (node.kind === 'connection' && !node.connected) return null
  return <Items node={node} connectionId={connectionId} />
}

function Items({
  node,
  connectionId
}: {
  node: TreeNode
  connectionId: string
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const access = useAdminAccess(connectionId)
  const { open, setUnlocked } = useDatabaseAdminStore.getState()
  const appearance = useSavedConnection(connectionId)?.config.appearance
  const readOnlyByDefault = appearance?.readOnlyByDefault === true
  // Unlocking a production connection asks first; other connections unlock at once.
  const unlock = (): void => {
    if (appearance?.environment === 'production') open({ kind: 'unlock', connectionId })
    else setUnlocked(connectionId, true)
  }
  const disabled = access !== 'unlocked'

  const item = (
    key: string,
    label: string,
    dialog: AdminDialog,
    enabled = !disabled
  ): React.JSX.Element => (
    <ContextMenu.Item
      key={key}
      className={MENU_ITEM}
      disabled={!enabled}
      onSelect={() => open(dialog)}
    >
      {label}
    </ContextMenu.Item>
  )

  const items: React.JSX.Element[] = []
  if (node.kind === 'connection') {
    items.push(
      item('createDatabase', t('menu.createDatabase'), { kind: 'createDatabase', connectionId })
    )
  } else if (node.kind === 'database' || node.kind === 'group') {
    const database = node.database
    items.push(
      item('createCollection', t('menu.createCollection'), {
        kind: 'createCollection',
        connectionId,
        database
      })
    )
    if (node.kind === 'database') {
      items.push(
        item('dropDatabase', t('menu.dropDatabase'), {
          kind: 'dropDatabase',
          connectionId,
          database
        })
      )
    }
  } else if (node.kind === 'collection') {
    const view = node.collectionType === 'view'
    // MongoDB renames neither views nor time series collections.
    if (node.collectionType === 'collection') {
      items.push(
        item('rename', t('menu.renameCollection'), { kind: 'renameCollection', ref: node.ref })
      )
      // Read-only access and locked connections can still look at the rules.
      items.push(
        item('validation', t('menu.validation'), { kind: 'validation', ref: node.ref }, true)
      )
    }
    items.push(
      item('drop', view ? t('menu.dropView') : t('menu.dropCollection'), {
        kind: 'dropCollection',
        ref: node.ref,
        view
      })
    )
  }

  return (
    <>
      <ContextMenu.Separator className={MENU_SEPARATOR} />
      {access === 'noAccess' && (
        <ContextMenu.Label className={MENU_LABEL}>{t('menu.noAccess')}</ContextMenu.Label>
      )}
      {access === 'locked' && (
        <ContextMenu.Item className={MENU_ITEM} onSelect={unlock}>
          {t('menu.unlock')}
        </ContextMenu.Item>
      )}
      {items}
      {access === 'unlocked' && readOnlyByDefault && node.kind === 'connection' && (
        <ContextMenu.Item className={MENU_ITEM} onSelect={() => setUnlocked(connectionId, false)}>
          {t('menu.lock')}
        </ContextMenu.Item>
      )}
    </>
  )
}
