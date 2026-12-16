import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { useSavedConnection } from '../connections/store'
import { CreateCollectionDialog } from './CreateCollectionDialog'
import { DropDialog } from './DropDialog'
import { RenameCollectionDialog } from './RenameCollectionDialog'
import { useDatabaseAdminStore } from './store'
import { ValidationDialog } from './ValidationDialog'

/**
 * The dialog opened from the tree's context menu (the menu closes before the dialog
 * shows, so the dialogs live here). Mount once next to the tree.
 */
export function DatabaseAdminDialogs(): React.JSX.Element | null {
  const dialog = useDatabaseAdminStore((s) => s.dialog)
  const close = useDatabaseAdminStore((s) => s.close)
  if (!dialog) return null
  switch (dialog.kind) {
    case 'createDatabase':
      return <CreateCollectionDialog connectionId={dialog.connectionId} onClose={close} />
    case 'createCollection':
      return (
        <CreateCollectionDialog
          connectionId={dialog.connectionId}
          database={dialog.database}
          onClose={close}
        />
      )
    case 'dropDatabase':
      return (
        <DropDialog
          target={{
            kind: 'database',
            connectionId: dialog.connectionId,
            database: dialog.database
          }}
          onClose={close}
        />
      )
    case 'dropCollection':
      return (
        <DropDialog
          target={{ kind: 'collection', ref: dialog.ref, view: dialog.view }}
          onClose={close}
        />
      )
    case 'renameCollection':
      return <RenameCollectionDialog collection={dialog.ref} onClose={close} />
    case 'validation':
      return <ValidationDialog collection={dialog.ref} onClose={close} />
    case 'unlock':
      return <UnlockDialog connectionId={dialog.connectionId} onClose={close} />
  }
}

/** Unlocking database changes on a production connection asks first. */
function UnlockDialog({
  connectionId,
  onClose
}: {
  connectionId: string
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const name = useSavedConnection(connectionId)?.config.name ?? ''
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('unlock.title')}
      message={t('unlock.message', { connection: name })}
      confirmLabel={t('unlock.confirm')}
      danger
      onConfirm={() => useDatabaseAdminStore.getState().setUnlocked(connectionId, true)}
    />
  )
}
