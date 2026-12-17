import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { JobInfo } from '@shared/types/import-export'
import { Button } from '@renderer/components/ui/Button'
import { useIsServerMode } from '@renderer/platform/mode'
import { startDownload } from '@renderer/platform/transfers'
import { forgetJob } from './jobs-store'
import { outcomeTone, progressFraction } from './jobs-model'
import { WriteErrorDetails } from '../documents/WriteErrorDetails'
import { ProgressBar } from './ProgressBar'
import { useDocumentErrorText, useJobTexts } from './use-job-text'

const TONE_TEXT = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  neutral: 'text-fg-muted'
} as const

/** One job of the Jobs popover: progress while running, outcome and actions when finished. */
export function JobRow({ job }: { job: JobInfo }): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const texts = useJobTexts()(job)
  const documentError = useDocumentErrorText()
  const serverMode = useIsServerMode()
  const [showErrors, setShowErrors] = useState(false)
  const running = job.state === 'running'
  const tone = outcomeTone(job)
  const errors = job.result?.errors ?? []
  const download = job.result?.download

  const dismiss = (): void => {
    void window.api.jobs
      .dismiss(job.id)
      .then(() => forgetJob(job.id))
      .catch(() => undefined)
  }

  return (
    <li className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{texts.title}</span>
        <span className="truncate text-ui-sm text-fg-muted" title={texts.subject}>
          {texts.subject}
        </span>
      </div>
      {running && (
        <ProgressBar
          value={progressFraction(job)}
          label={t('jobs.progressLabel', { title: texts.title })}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-3 text-ui-sm text-fg-muted">
        <span>{texts.amounts}</span>
        {texts.speed && <span>{texts.speed}</span>}
      </div>
      {texts.outcome && <p className={`text-ui-sm ${TONE_TEXT[tone]}`}>{texts.outcome}</p>}
      {job.result?.indexErrors && job.result.indexErrors.length > 0 && (
        <p className="text-ui-sm text-warning">
          {t('jobs.indexErrors', { count: job.result.indexErrors.length })}
        </p>
      )}
      {showErrors && errors.length > 0 && (
        <ul className="max-h-40 overflow-auto rounded-control bg-surface-muted px-2 py-1 font-mono text-ui-sm select-text">
          {errors.map((error) => (
            <li key={`${error.index}:${error.line ?? ''}`} className="break-words">
              {documentError(error)}
              <WriteErrorDetails details={error.details} className="mb-1 pl-3 font-sans" />
            </li>
          ))}
          {job.result?.errorsTruncated && <li className="text-fg-muted">{t('jobs.moreErrors')}</li>}
        </ul>
      )}
      <div className="flex flex-wrap justify-end gap-1">
        {errors.length > 0 && (
          <Button variant="subtle" size="sm" onClick={() => setShowErrors((v) => !v)}>
            {showErrors ? t('jobs.hideErrors') : t('jobs.showErrors', { count: errors.length })}
          </Button>
        )}
        {running ? (
          <Button
            variant="subtle"
            size="sm"
            onClick={() => void window.api.jobs.cancel(job.id).catch(() => undefined)}
          >
            {t('jobs.cancel')}
          </Button>
        ) : (
          <>
            {serverMode && download && job.state === 'done' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => startDownload(download.token, download.fileName)}
              >
                {t('jobs.download')}
              </Button>
            )}
            <Button variant="subtle" size="sm" onClick={dismiss}>
              {t('jobs.dismiss')}
            </Button>
          </>
        )}
      </div>
    </li>
  )
}
