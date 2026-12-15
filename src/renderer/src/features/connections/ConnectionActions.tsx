import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { DialogFooter } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useErrorText } from './error-text'
import { useConnectionsStore } from './store'
import { SpinnerIcon } from '@renderer/components/ui/icons'

export interface ConnectionActionsProps {
  connection: SavedConnection
  /** Delete, Duplicate and Edit are offered (false for non-admins in server mode). */
  canManage?: boolean
  connecting: boolean
  /** Translated error of the last connection attempt. */
  error: string | null
  /** Runs an action that leaves the connection, asking about unsaved changes first. */
  guard: (action: () => void) => void
  onConnect: () => void
  onEdit: () => void
  onDuplicated: (copy: SavedConnection) => void
  onDeleted: () => void
}

/** Bottom bar of the manager's detail pane: Delete…, Duplicate, Edit, Connect/Disconnect. */
export function ConnectionActions({
  connection,
  canManage = true,
  connecting,
  error,
  guard,
  onConnect,
  onEdit,
  onDuplicated,
  onDeleted
}: ConnectionActionsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()
  const { config } = connection
  const status = useConnectionsStore((state) => state.statuses[config.id])
  const upsertSaved = useConnectionsStore((state) => state.upsertSaved)
  const removeSaved = useConnectionsStore((state) => state.removeSaved)
  const disconnect = useConnectionsStore((state) => state.disconnect)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const isOpen = status?.state === 'connected' || status?.state === 'connecting'
  const production = config.appearance.environment === 'production'

  const duplicate = async (): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      const copy = await window.api.connections.duplicate(config.id)
      upsertSaved(copy)
      onDuplicated(copy)
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const shownError = actionError ?? error

  return (
    <DialogFooter
      start={
        <>
          {canManage && (
            <Button variant="danger-ghost" onClick={() => setDeleteOpen(true)}>
              {t('actions.delete')}
            </Button>
          )}
          <div role="status" aria-live="polite" className="min-w-0 flex-1">
            {shownError && <InlineStatus tone="danger">{shownError}</InlineStatus>}
          </div>
        </>
      }
    >
      {canManage && (
        <>
          <Button onClick={() => guard(() => void duplicate())} disabled={busy}>
            {t('actions.duplicate')}
          </Button>
          <Button onClick={onEdit}>{t('actions.edit')}</Button>
        </>
      )}
      {isOpen && !connecting ? (
        <Button onClick={() => void disconnect(config.id)}>{t('actions.disconnect')}</Button>
      ) : (
        <Button variant="primary" onClick={onConnect} disabled={connecting}>
          {connecting && <SpinnerIcon className="size-3.5" />}
          {connecting ? t('actions.connecting') : t('actions.connect')}
        </Button>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('delete.title')}
        message={
          production
            ? t('delete.messageProduction', { name: config.name })
            : t('delete.message', { name: config.name })
        }
        confirmLabel={t('delete.confirm')}
        danger
        typedConfirmation={production ? config.name : undefined}
        onConfirm={async () => {
          if (isOpen) await disconnect(config.id)
          await window.api.connections.delete(config.id)
          removeSaved(config.id)
          onDeleted()
        }}
      />
    </DialogFooter>
  )
}
