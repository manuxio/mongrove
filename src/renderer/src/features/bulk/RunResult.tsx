import { useTranslation } from 'react-i18next'
import type { BulkBatchSummary, BulkKind } from '@shared/types/bulk'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { WriteErrorDetails } from '../documents/WriteErrorDetails'
import type { BackupInfo, RunOutcome } from './use-bulk-run'

/** The card shown over the preview once a change ran: counts, batches, backup. */
export function RunResult({
  outcome,
  kind
}: {
  outcome: RunOutcome
  kind: BulkKind
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const batch = outcome.kind === 'cancelled' ? undefined : outcome.response.batch
  const partial = outcome.kind === 'cancelled' || (batch?.stopped ?? false)
  const failed = (batch?.failedBatches ?? 0) > 0
  const tone = partial || failed ? 'warning' : 'success'
  let headline: string
  if (outcome.kind === 'cancelled') headline = t('result.cancelled')
  else if (outcome.kind === 'updated') {
    headline = t('result.updated', {
      matched: outcome.response.matchedCount,
      modified: outcome.response.modifiedCount
    })
  } else headline = t('result.deleted', { count: outcome.response.deletedCount })

  return (
    <section
      aria-label={t('result.label')}
      className="flex flex-col gap-2 rounded-panel border border-border bg-panel px-4 py-3"
    >
      <InlineStatus tone={tone} role="status" className="font-medium">
        {headline}
      </InlineStatus>
      {batch && <BatchLines batch={batch} kind={kind} />}
      {outcome.backup && <BackupLine backup={outcome.backup} />}
      {outcome.kind !== 'cancelled' && (
        <p className="text-ui-sm text-fg-muted">{t('result.reloaded')}</p>
      )}
    </section>
  )
}

function BatchLines({
  batch,
  kind
}: {
  batch: BulkBatchSummary
  kind: BulkKind
}): React.JSX.Element {
  const { t } = useTranslation('bulk')
  return (
    <div className="flex flex-col gap-1 text-ui-sm">
      <p className="text-fg-muted">{t('result.batches', { count: batch.batches })}</p>
      {batch.stopped && (
        <p className="text-warning">
          {kind === 'update' ? t('result.stoppedUpdate') : t('result.stoppedDelete')}
        </p>
      )}
      {batch.failedBatches > 0 && (
        <>
          <p className="text-danger">
            {t('result.failed', { batches: batch.failedBatches, documents: batch.failedDocuments })}
          </p>
          <ul className="flex max-h-32 flex-col gap-0.5 overflow-auto font-mono text-[length:var(--text-code)] text-fg-muted">
            {batch.errors.map((error, index) => (
              <li key={index} className="break-words select-text">
                {t('result.batchError', { documents: error.documents, message: error.message })}
                <WriteErrorDetails details={error.details} className="mb-1 pl-3 font-sans" />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function BackupLine({ backup }: { backup: BackupInfo }): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const where = backup.path ?? backup.fileName ?? ''
  return (
    <p className="text-ui-sm break-all text-fg-muted select-text">
      {t('result.backup', { count: backup.documents, file: where })}
    </p>
  )
}
