import { Popover } from 'radix-ui'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { JobRow } from './JobRow'
import { dismissFinished, useJobsStore } from './jobs-store'
import { finishedCount, runningCount, sortJobs } from './jobs-model'

/**
 * Status-bar entry of the import / export jobs: "N running" with a spinner, or the number
 * of finished jobs; opens the Jobs popover. Hidden while there is no job.
 */
export function JobsIndicator(): React.JSX.Element | null {
  const { t } = useTranslation('importExport')
  const jobs = useJobsStore((s) => s.jobs)
  const open = useJobsStore((s) => s.popoverOpen)
  const setOpen = useJobsStore((s) => s.setPopoverOpen)
  const list = useMemo(() => sortJobs(jobs), [jobs])
  const running = runningCount(jobs)
  const finished = finishedCount(jobs)
  if (list.length === 0) return null

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-chip px-1.5 hover:bg-hover hover:text-fg"
          aria-label={t('jobs.indicatorLabel', { running, finished })}
        >
          {running > 0 && <SpinnerIcon className="size-3" />}
          {running > 0
            ? t('jobs.running', { count: running })
            : t('jobs.finished', { count: finished })}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label={t('jobs.title')}
          className="z-50 flex max-h-[70vh] w-[28rem] flex-col overflow-hidden rounded-panel border border-border bg-popover text-fg shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <h2 className="font-semibold">{t('jobs.title')}</h2>
            {finished > 0 && (
              <Button variant="link" size="sm" onClick={() => void dismissFinished()}>
                {t('jobs.clearFinished')}
              </Button>
            )}
          </div>
          <ul className="min-h-0 overflow-auto">
            {list.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
