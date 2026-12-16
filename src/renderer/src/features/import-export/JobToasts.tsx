import { useTranslation } from 'react-i18next'
import type { JobInfo } from '@shared/types/import-export'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { AlertIcon, CheckIcon, CloseIcon } from '@renderer/components/ui/icons'
import { useIsServerMode } from '@renderer/platform/mode'
import { startDownload } from '@renderer/platform/transfers'
import { useJobsStore } from './jobs-store'
import { outcomeTone } from './jobs-model'
import { useJobTexts } from './use-job-text'

/** Notifications of finished jobs, bottom right (they hide after a few seconds). */
export function JobToasts(): React.JSX.Element | null {
  const toasts = useJobsStore((s) => s.toasts)
  const jobs = useJobsStore((s) => s.jobs)
  const shown = toasts.map((id) => jobs[id]).filter((job): job is JobInfo => job !== undefined)
  if (shown.length === 0) return null
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-50 flex w-80 flex-col gap-2">
      {shown.map((job) => (
        <JobToast key={job.id} job={job} />
      ))}
    </div>
  )
}

function JobToast({ job }: { job: JobInfo }): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const texts = useJobTexts()(job)
  const serverMode = useIsServerMode()
  const tone = outcomeTone(job)
  const { dismissToast, setPopoverOpen } = useJobsStore.getState()
  const download = job.result?.download
  return (
    <div
      role="status"
      className="pointer-events-auto flex flex-col gap-1.5 rounded-panel border border-border bg-popover p-3 text-fg shadow-lg"
    >
      <div className="flex items-start gap-2">
        <span
          className={
            tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-warning'
          }
        >
          {tone === 'success' ? <CheckIcon className="size-4" /> : <AlertIcon className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{texts.title}</p>
          <p className="truncate text-ui-sm text-fg-muted">{texts.subject}</p>
          {texts.outcome && <p className="text-ui-sm">{texts.outcome}</p>}
        </div>
        <IconButton
          size="xs"
          label={t('jobs.closeNotification')}
          onClick={() => dismissToast(job.id)}
        >
          <CloseIcon />
        </IconButton>
      </div>
      <div className="flex justify-end gap-1">
        {serverMode && download && job.state === 'done' && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => startDownload(download.token, download.fileName)}
          >
            {t('jobs.download')}
          </Button>
        )}
        <Button
          variant="subtle"
          size="sm"
          onClick={() => {
            dismissToast(job.id)
            setPopoverOpen(true)
          }}
        >
          {t('jobs.show')}
        </Button>
      </div>
    </div>
  )
}
