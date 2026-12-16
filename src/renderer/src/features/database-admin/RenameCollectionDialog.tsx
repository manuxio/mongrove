import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { collectionNameError } from '@shared/database-admin/names'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { InlineStatus } from '../../components/ui/InlineStatus'
import { Switch } from '../../components/ui/Switch'
import { TextField } from '../../components/ui/TextField'
import { useTypedConfirmation } from './access'
import { closeTabsWhere, refreshDatabase, retargetTabs, sameCollection } from './after-change'
import { useAdminErrorText } from './errors'

/**
 * *Rename collection*: a new name in the same database. *Replace an existing collection*
 * (dropTarget) drops the collection that has the new name; it is destructive, so the
 * button turns red and, on connections with typed confirmation, the target name must be
 * typed. Open query tabs follow the collection to its new name.
 */
export function RenameCollectionDialog({
  collection: ref,
  onClose
}: {
  collection: CollectionRef
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  const typed = useTypedConfirmation(ref.connectionId)
  const [newName, setNewName] = useState(ref.collection)
  const [dropTarget, setDropTarget] = useState(false)
  const [confirmName, setConfirmName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const errorText = useAdminErrorText()
  const confirmed = !dropTarget || !typed || confirmName === newName
  const canSubmit = !busy && newName !== ref.collection && confirmed

  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    const code = collectionNameError(ref.database, newName)
    setNameError(code ? t(code) : undefined)
    if (code) return
    setBusy(true)
    setFailure(null)
    try {
      await window.api.databaseAdmin.renameCollection({
        ...ref,
        newName,
        ...(dropTarget ? { dropTarget: true } : {}),
        ...(dropTarget && typed ? { confirmName } : {})
      })
      const target = { ...ref, collection: newName }
      // The replaced collection is gone: its tabs close; the renamed one's tabs follow it.
      if (dropTarget) closeTabsWhere((tab) => sameCollection(tab, target))
      retargetTabs(ref, newName)
      refreshDatabase(ref.connectionId, ref.database)
      onClose()
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('rename.title')}
      description={`${ref.database}.${ref.collection}`}
      size="sm"
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" variant={dropTarget ? 'danger' : 'primary'} disabled={!canSubmit}>
            {t('rename.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('rename.newName')}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          error={nameError}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          mono
        />
        <Switch
          checked={dropTarget}
          onCheckedChange={setDropTarget}
          label={t('rename.dropTarget')}
          description={t('rename.dropTargetHint')}
        />
        {dropTarget && typed && (
          <TextField
            label={t('drop.typeToConfirm', { name: newName })}
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            mono
          />
        )}
        <p className="break-words text-fg-muted">{t('rename.tabsNote')}</p>
        {failure && (
          <InlineStatus tone="danger" role="alert">
            {failure}
          </InlineStatus>
        )}
      </div>
    </Dialog>
  )
}
