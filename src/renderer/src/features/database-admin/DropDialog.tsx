import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { InlineStatus } from '../../components/ui/InlineStatus'
import { TextField } from '../../components/ui/TextField'
import { useSavedConnection } from '../connections/store'
import { useTypedConfirmation } from './access'
import {
  closeTabsWhere,
  refreshConnection,
  refreshDatabase,
  sameCollection,
  wasLastCollection
} from './after-change'
import { useAdminErrorText } from './errors'

export type DropTarget =
  | { kind: 'database'; connectionId: string; database: string }
  | { kind: 'collection'; ref: CollectionRef; view: boolean }

/**
 * Confirms a drop: always asked, the name typed on connections with typed confirmation
 * (main checks it again). Server errors stay in the dialog.
 */
export function DropDialog({
  target,
  onClose
}: {
  target: DropTarget
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const connectionId = target.kind === 'database' ? target.connectionId : target.ref.connectionId
  const connectionName = useSavedConnection(connectionId)?.config.name ?? ''
  const typed = useTypedConfirmation(connectionId)
  const name = target.kind === 'database' ? target.database : target.ref.collection
  const [confirmName, setConfirmName] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const errorText = useAdminErrorText()
  const canConfirm = !busy && (!typed || confirmName === name)

  const confirm = async (): Promise<void> => {
    if (!canConfirm) return
    setBusy(true)
    setFailure(null)
    try {
      const confirmation = typed ? { confirmName } : {}
      if (target.kind === 'database') {
        await window.api.databaseAdmin.dropDatabase({
          connectionId,
          database: target.database,
          ...confirmation
        })
        closeTabsWhere(
          (tab) => tab.connectionId === connectionId && tab.database === target.database
        )
        refreshConnection(connectionId)
      } else {
        const { ref } = target
        // Read before the refresh drops the cached contents.
        const last = wasLastCollection(ref.connectionId, ref.database)
        await window.api.databaseAdmin.dropCollection({ ...ref, ...confirmation })
        closeTabsWhere((tab) => sameCollection(tab, ref))
        if (last) refreshConnection(ref.connectionId)
        else refreshDatabase(ref.connectionId, ref.database)
      }
      onClose()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const title =
    target.kind === 'database'
      ? t('drop.databaseTitle')
      : target.view
        ? t('drop.viewTitle')
        : t('drop.collectionTitle')
  const message =
    target.kind === 'database'
      ? t('drop.databaseMessage', { database: name, connection: connectionName })
      : target.view
        ? t('drop.viewMessage', { namespace: `${target.ref.database}.${name}` })
        : t('drop.collectionMessage', { namespace: `${target.ref.database}.${name}` })

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      size="sm"
      onSubmit={() => void confirm()}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={!canConfirm}>
            {t('drop.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="break-words">{message}</p>
        <p className="break-words text-fg-muted">{t('drop.tabsNote')}</p>
        {typed && (
          <TextField
            label={t('drop.typeToConfirm', { name })}
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            mono
          />
        )}
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}
