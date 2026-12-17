import { useTranslation } from 'react-i18next'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { WriteErrorDetails } from '../WriteErrorDetails'
import type { PasteSummary } from './paste-model'

/** Failures listed in the summary; the rest are counted. */
const LISTED_FAILURES = 20

/** Final summary: inserted, replaced, skipped, failed with reasons, not written. */
export function PasteSummaryView({ summary }: { summary: PasteSummary }): React.JSX.Element {
  const { t, i18n } = useTranslation('paste')
  const reason = (code: string, message: string): string => {
    const text = i18n.exists(code) ? t(code) : ''
    return [text, message].filter(Boolean).join(' ')
  }
  const failures = summary.failed.slice(0, LISTED_FAILURES)
  const more = summary.failed.length - failures.length
  return (
    <div role="status" className="flex flex-col gap-2">
      <h3 className="font-semibold">{t('summary.title')}</h3>
      <ul className="flex flex-col gap-1">
        <li>
          <InlineStatus tone="success">
            {t('summary.inserted', { count: summary.inserted })}
          </InlineStatus>
        </li>
        {summary.replaced > 0 && <li>{t('summary.replaced', { count: summary.replaced })}</li>}
        {summary.skipped > 0 && <li>{t('summary.skipped', { count: summary.skipped })}</li>}
        {summary.failed.length > 0 && (
          <li>
            <InlineStatus tone="danger">
              {t('summary.failed', { count: summary.failed.length })}
            </InlineStatus>
          </li>
        )}
        {summary.notWritten > 0 && (
          <li>
            <InlineStatus tone="warning">
              {t('summary.notWritten', { count: summary.notWritten })}
            </InlineStatus>
          </li>
        )}
      </ul>
      {summary.stopped && <p className="text-fg-muted">{t('summary.stopped')}</p>}
      {summary.cancelled && <p className="text-fg-muted">{t('summary.cancelled')}</p>}
      {failures.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-ui-sm text-danger select-text">
          {failures.map((failure) => (
            <li key={failure.index} className="break-words">
              {t('summary.failure', {
                index: failure.index + 1,
                message: reason(failure.errorCode, failure.errorMessage)
              })}
              <WriteErrorDetails
                details={failure.errorDetails}
                className="mt-0.5 mb-1 pl-4 text-fg"
              />
            </li>
          ))}
          {more > 0 && <li className="text-fg-muted">{t('more', { count: more })}</li>}
        </ul>
      )}
    </div>
  )
}
