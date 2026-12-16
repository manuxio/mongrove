/**
 * Pure model of the jobs list (features/import-export.md, "Jobs"): ordering, counts,
 * progress fractions and duration splitting. No React, i18n or IPC here.
 */
import type { JobInfo, JobState } from '@shared/types/import-export'

export type JobsById = Readonly<Record<string, JobInfo>>

export function isFinished(state: JobState): boolean {
  return state !== 'running'
}

/** Newest first (by start date, then id for a stable order). */
export function sortJobs(jobs: JobsById): JobInfo[] {
  return Object.values(jobs).sort((a, b) =>
    a.startedAt === b.startedAt ? b.id.localeCompare(a.id) : b.startedAt.localeCompare(a.startedAt)
  )
}

export function runningCount(jobs: JobsById): number {
  return Object.values(jobs).filter((job) => job.state === 'running').length
}

export function finishedCount(jobs: JobsById): number {
  return Object.values(jobs).filter((job) => isFinished(job.state)).length
}

/**
 * Applies a `jobs:changed` event. Returns the new map and whether the job has just finished
 * (it was running, or unknown, and is now done / failed / cancelled): that is when a
 * notification shows.
 */
export function applyJobChange(
  jobs: JobsById,
  job: JobInfo
): { jobs: JobsById; justFinished: boolean } {
  const previous = jobs[job.id]
  const justFinished =
    isFinished(job.state) && (previous === undefined || !isFinished(previous.state))
  return { jobs: { ...jobs, [job.id]: job }, justFinished }
}

export function removeJob(jobs: JobsById, jobId: string): JobsById {
  if (!(jobId in jobs)) return jobs
  const next = { ...jobs }
  delete next[jobId]
  return next
}

/**
 * Completed share of a job (0–1), or null when no total is known (indeterminate bar).
 * Exports use the expected documents, imports the file size.
 */
export function progressFraction(job: JobInfo): number | null {
  if (job.state === 'done') return 1
  const { documents, totalDocuments, bytes, totalBytes } = job.progress
  if (totalDocuments !== undefined && totalDocuments > 0) {
    return Math.min(1, documents / totalDocuments)
  }
  if (totalBytes !== undefined && totalBytes > 0) return Math.min(1, bytes / totalBytes)
  return null
}

export type DurationUnit = 'second' | 'minute' | 'hour'

/** A number of seconds as one rounded value in the largest sensible unit. */
export function durationParts(seconds: number): { value: number; unit: DurationUnit } {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return { value: s, unit: 'second' }
  if (s < 3600) return { value: Math.round(s / 60), unit: 'minute' }
  return { value: Math.round((s / 3600) * 10) / 10, unit: 'hour' }
}

/** Outcome tone of a finished job: a done import with failed documents is a warning. */
export function outcomeTone(job: JobInfo): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (job.state) {
    case 'running':
      return 'neutral'
    case 'cancelled':
      return 'warning'
    case 'failed':
      return 'danger'
    case 'done':
      return (job.result?.failed ?? 0) > 0 || (job.result?.truncatedCells ?? 0) > 0
        ? 'warning'
        : 'success'
  }
}
