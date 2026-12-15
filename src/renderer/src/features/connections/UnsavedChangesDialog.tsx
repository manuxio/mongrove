import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'

export interface UnsavedChangesDialogProps {
  open: boolean
  /** Name of the connection with unsaved changes. */
  name: string
  /** Saves; resolves to false when saving failed (the error is shown in the panel). */
  onSave: () => Promise<boolean>
  onDiscard: () => void
  onCancel: () => void
}

/** Save / Discard / Cancel before leaving a connection with unsaved appearance changes. */
export function UnsavedChangesDialog({
  open,
  name,
  onSave,
  onDiscard,
  onCancel
}: UnsavedChangesDialogProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      await onSave()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel()
      }}
      title={t('unsaved.title')}
      size="sm"
      footer={
        <>
          <Button variant="subtle" onClick={onCancel} disabled={busy}>
            {t('unsaved.cancel')}
          </Button>
          <Button onClick={onDiscard} disabled={busy}>
            {t('unsaved.discard')}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy} autoFocus>
            {t('unsaved.save')}
          </Button>
        </>
      }
    >
      <p className="break-words">{t('unsaved.message', { name })}</p>
    </Dialog>
  )
}
