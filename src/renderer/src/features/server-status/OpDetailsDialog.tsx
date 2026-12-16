import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { isCollectionScanPlan } from '@shared/indexes/suggest'
import type { CurrentOpEntry } from '@shared/types/server-status'
import { IndexSuggestion } from '../indexes/IndexSuggestion'
import { decodePayload } from './decode'
import { DocumentDialog } from './DocumentDialog'
import { suggestionTarget } from './suggestion-target'

/** The whole `$currentOp` document of an operation, with an index suggestion on COLLSCAN. */
export function OpDetailsDialog({
  op,
  connectionId,
  createLocked,
  onClose
}: {
  op: CurrentOpEntry | null
  connectionId: string
  createLocked: boolean
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation(['serverStatus', 'indexes'])
  const raw = useMemo(() => (op ? decodePayload(op.raw) : null), [op])
  const suggestion = useMemo(
    () =>
      op && isCollectionScanPlan(op.planSummary)
        ? suggestionTarget(connectionId, op.ns, decodePayload(op.command))
        : null,
    [op, connectionId]
  )
  return (
    <DocumentDialog
      open={op !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('details.opTitle', { opid: op?.opidText ?? '' })}
      description={op?.ns}
      value={raw}
    >
      {suggestion && (
        <IndexSuggestion
          target={suggestion.target}
          shape={suggestion.shape}
          locked={createLocked}
          lockedReason={t('indexes:toolbar.createLocked')}
        />
      )}
    </DocumentDialog>
  )
}
