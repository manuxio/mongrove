import { useTranslation } from 'react-i18next'
import { BYTES_PER_MB } from '@shared/types/settings'
import { Button } from '@renderer/components/ui/Button'
import { SpinnerIcon } from './icons'

interface PartialResultBarProps {
  /** Documents are still arriving. */
  loading: boolean
  documents: number
  bytes: number
  /** Most data one more download reads (Settings › Queries and results). */
  stepMb: number
  /** Extra line, e.g. that the pipeline runs again. */
  note?: string
  onLoadMore: () => void
  onDismiss: () => void
  onStop: () => void
}

/**
 * Above a page that is not completely loaded (features/progressive-results.md): progress with
 * Stop while it loads, then "Download more data (max N MB)?".
 */
export function PartialResultBar({
  loading,
  documents,
  bytes,
  stepMb,
  note,
  onLoadMore,
  onDismiss,
  onStop
}: PartialResultBarProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const loaded = { count: documents, size: bytes / BYTES_PER_MB }
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-muted px-3 py-1.5"
    >
      {loading && <SpinnerIcon className="size-3.5 text-accent" />}
      <span className="text-fg-muted">
        {loading ? t('partial.loading', loaded) : t('partial.loaded', loaded)}
      </span>
      {loading ? (
        <Button size="sm" onClick={onStop}>
          {t('partial.stop')}
        </Button>
      ) : (
        <>
          <span className="font-medium text-fg">{t('partial.question', { max: stepMb })}</span>
          {note && <span className="text-fg-muted">{note}</span>}
          <Button size="sm" variant="primary" onClick={onLoadMore}>
            {t('partial.download')}
          </Button>
          <Button size="sm" onClick={onDismiss}>
            {t('partial.dismiss')}
          </Button>
        </>
      )}
    </div>
  )
}
