import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { shellText } from '../results/value-display'

/** `_id`s listed in the confirmation; the rest are counted. */
export const LISTED_IDS = 10

interface DeleteDocumentsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  database: string
  collection: string
  /** `_id`s of the documents to delete (decoded BSON values). */
  ids: readonly unknown[]
  /** The connection asks for typed confirmation: the collection name must be typed. */
  typedConfirmation: boolean
  onConfirm: () => Promise<void>
}

/** *Delete 3 documents from database.collection?* with the first `_id`s. */
export function DeleteDocumentsDialog({
  open,
  onOpenChange,
  database,
  collection,
  ids,
  typedConfirmation,
  onConfirm
}: DeleteDocumentsDialogProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const listed = ids.slice(0, LISTED_IDS)
  const more = ids.length - listed.length
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('delete.title', { count: ids.length })}
      message={
        <div className="flex flex-col gap-2">
          <p>
            {t('delete.message', {
              count: ids.length,
              namespace: `${database}.${collection}`
            })}
          </p>
          <ul
            aria-label={t('delete.idsLabel')}
            className="flex flex-col gap-0.5 font-mono text-ui-sm text-fg-muted select-text"
          >
            {listed.map((id, index) => (
              <li key={index} className="truncate">
                {shellText(id)}
              </li>
            ))}
          </ul>
          {more > 0 && <p className="text-fg-muted">{t('delete.more', { count: more })}</p>}
        </div>
      }
      confirmLabel={t('delete.confirm', { count: ids.length })}
      danger
      typedConfirmation={typedConfirmation ? collection : undefined}
      onConfirm={onConfirm}
    />
  )
}
