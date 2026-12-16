import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import type { IndexDetails } from '@shared/types/indexes'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { formatIndexKey } from '../explorer/index-format'

interface DropIndexDialogProps {
  /** The index to drop; null when closed. */
  index: IndexDetails | null
  onClose: () => void
  target: CollectionRef
  /** The connection asks for typed confirmation: the collection name must be typed. */
  typedConfirmation: boolean
  onDropped: () => void
}

/** *Drop index name from database.collection?* with its keys. */
export function DropIndexDialog({
  index,
  onClose,
  target,
  typedConfirmation,
  onDropped
}: DropIndexDialogProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const name = index?.name ?? ''
  return (
    <ConfirmDialog
      open={index !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('drop.title')}
      message={
        <div className="flex flex-col gap-2">
          <p>{t('drop.message', { name, namespace: `${target.database}.${target.collection}` })}</p>
          {index && <CodeBlock>{formatIndexKey(index.key)}</CodeBlock>}
        </div>
      }
      confirmLabel={t('drop.confirm')}
      danger
      typedConfirmation={typedConfirmation ? target.collection : undefined}
      onConfirm={async () => {
        await window.api.indexes.drop({
          connectionId: target.connectionId,
          database: target.database,
          collection: target.collection,
          name,
          ...(typedConfirmation ? { confirmName: target.collection } : {})
        })
        onDropped()
      }}
    />
  )
}
