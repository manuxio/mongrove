import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { CloseIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { GridFsError } from './GridFsError'
import { dismissOutcome, useTransfersStore } from './transfers'

/** Progress of the tab's download or upload (with Cancel), then its outcome. */
export function GridFsTransferBar({ tabId }: { tabId: string }): React.JSX.Element | null {
  const { t } = useTranslation('gridfs')
  const { formatBytes } = useFormat()
  const running = useTransfersStore((s) => s.running[tabId])
  const outcome = useTransfersStore((s) => s.outcomes[tabId])

  if (running) {
    const progress = running.progress
    const percent =
      progress && progress.totalBytes > 0
        ? Math.min(100, Math.round((progress.bytes / progress.totalBytes) * 100))
        : null
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-3 rounded-panel border border-border px-3 py-2"
      >
        <span className="min-w-0 flex-1 truncate">
          {progress
            ? t(`transfer.${running.kind}Progress`, {
                index: progress.fileIndex + 1,
                count: progress.fileCount,
                name: progress.filename,
                bytes: formatBytes(progress.bytes),
                total: formatBytes(progress.totalBytes)
              })
            : t(`transfer.${running.kind}Starting`)}
        </span>
        <progress
          className="h-2 w-48"
          max={100}
          value={percent ?? undefined}
          aria-label={t('transfer.progressLabel')}
        />
        <Button variant="danger-outline" size="sm" onClick={running.cancel}>
          {t('transfer.cancel')}
        </Button>
      </div>
    )
  }

  if (!outcome) return null
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        {'error' in outcome ? (
          <GridFsError error={outcome.error} />
        ) : (
          <InlineStatus
            tone={outcome.result.status === 'done' ? 'success' : 'warning'}
            role="status"
          >
            {t(
              `transfer.${outcome.kind}${outcome.result.status === 'done' ? 'Done' : 'Cancelled'}`,
              {
                count: outcome.result.files,
                bytes: formatBytes(outcome.result.bytes)
              }
            )}
          </InlineStatus>
        )}
      </div>
      <IconButton size="sm" label={t('transfer.dismiss')} onClick={() => dismissOutcome(tabId)}>
        <CloseIcon />
      </IconButton>
    </div>
  )
}
