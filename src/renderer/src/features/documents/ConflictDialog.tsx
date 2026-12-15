import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '@renderer/components/ui/Dialog'

export type ConflictKind = 'conflict' | 'notFound'
export type ConflictChoice = 'overwrite' | 'reload' | 'cancel'

interface ConflictDialogProps {
  /** null: closed. */
  kind: ConflictKind | null
  onChoose: (choice: ConflictChoice) => void
}

/**
 * Saving found the document changed (*Overwrite* or *Reload*) or deleted (*Reload*) by
 * someone else since it was read.
 */
export function ConflictDialog({ kind, onChoose }: ConflictDialogProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  return (
    <Dialog
      open={kind !== null}
      onOpenChange={(open) => {
        if (!open) onChoose('cancel')
      }}
      title={kind === 'notFound' ? t('conflict.deletedTitle') : t('conflict.changedTitle')}
      size="sm"
      layout="custom"
    >
      <DialogBody>
        <p className="break-words text-fg">
          {kind === 'notFound' ? t('conflict.deletedMessage') : t('conflict.changedMessage')}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onChoose('cancel')}>
          {t('conflict.cancel')}
        </Button>
        <Button
          variant={kind === 'notFound' ? 'primary' : 'secondary'}
          onClick={() => onChoose('reload')}
        >
          {t('conflict.reload')}
        </Button>
        {kind === 'conflict' && (
          <Button variant="danger" onClick={() => onChoose('overwrite')}>
            {t('conflict.overwrite')}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}
