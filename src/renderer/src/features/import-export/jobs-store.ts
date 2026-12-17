import { create } from 'zustand'
import type { JobInfo } from '@shared/types/import-export'
import { isServerMode } from '@renderer/platform/mode'
import { startDownload } from '@renderer/platform/transfers'
import { applyJobChange, isFinished, removeJob, type JobsById } from './jobs-model'
import { reloadAfterImport } from './reload-after-import'

/** How long a completion notification stays (ms). */
export const TOAST_MS = 8000

interface JobsState {
  jobs: JobsById
  /** Jobs popover of the status bar. */
  popoverOpen: boolean
  /** Ids of jobs whose completion notification is shown, oldest first. */
  toasts: string[]
  /** Server mode: exports started in this browser tab are downloaded when ready. */
  autoDownload: Record<string, true>
  setPopoverOpen: (open: boolean) => void
  dismissToast: (jobId: string) => void
  /** A job was started here (its first events may arrive before the start resolves). */
  started: (jobId: string, autoDownload: boolean) => void
}

export const useJobsStore = create<JobsState>()((set) => ({
  jobs: {},
  popoverOpen: false,
  toasts: [],
  autoDownload: {},
  setPopoverOpen: (popoverOpen) => set({ popoverOpen }),
  dismissToast: (jobId) => set((s) => ({ toasts: s.toasts.filter((id) => id !== jobId) })),
  started: (jobId, autoDownload) => {
    set((s) => (autoDownload ? { autoDownload: { ...s.autoDownload, [jobId]: true } } : s))
    // The job may already have finished (tiny exports).
    const job = useJobsStore.getState().jobs[jobId]
    if (job && isFinished(job.state)) maybeDownload(job)
  }
}))

function maybeDownload(job: JobInfo): void {
  const { autoDownload } = useJobsStore.getState()
  if (!autoDownload[job.id]) return
  useJobsStore.setState((s) => {
    const next = { ...s.autoDownload }
    delete next[job.id]
    return { autoDownload: next }
  })
  const download = job.result?.download
  if (job.state === 'done' && download && isServerMode()) {
    startDownload(download.token, download.fileName)
  }
}

/** Applies a `jobs:changed` event: updates the list and shows a notification on completion. */
export function receiveJob(job: JobInfo): void {
  const { jobs, justFinished } = applyJobChange(useJobsStore.getState().jobs, job)
  useJobsStore.setState((s) => ({
    jobs,
    toasts: justFinished && !s.toasts.includes(job.id) ? [...s.toasts, job.id] : s.toasts
  }))
  if (justFinished) {
    maybeDownload(job)
    // Partial imports wrote documents too: the open tabs of the collection read them.
    reloadAfterImport(job)
    setTimeout(() => useJobsStore.getState().dismissToast(job.id), TOAST_MS)
  }
}

export function forgetJob(jobId: string): void {
  useJobsStore.setState((s) => ({
    jobs: removeJob(s.jobs, jobId),
    toasts: s.toasts.filter((id) => id !== jobId)
  }))
}

let syncing = false

/** Loads the jobs and follows their events. Call once at start-up; returns a stop function. */
export function startJobsSync(): () => void {
  if (syncing) return () => undefined
  syncing = true
  const stops = [
    window.api.jobs.onChanged(receiveJob),
    window.api.jobs.onRemoved(({ jobId }) => forgetJob(jobId))
  ]
  void window.api.jobs
    .list()
    .then((list) => {
      // Events received meanwhile are newer than the list.
      useJobsStore.setState((s) => {
        const jobs: Record<string, JobInfo> = {}
        for (const job of list) jobs[job.id] = job
        return { jobs: { ...jobs, ...s.jobs } }
      })
    })
    .catch(() => undefined)
  return () => {
    syncing = false
    stops.forEach((stop) => stop())
  }
}

export async function dismissFinished(): Promise<void> {
  const finished = Object.values(useJobsStore.getState().jobs).filter((job) =>
    isFinished(job.state)
  )
  await Promise.all(
    finished.map((job) =>
      window.api.jobs
        .dismiss(job.id)
        .then(() => forgetJob(job.id))
        .catch(() => undefined)
    )
  )
}
