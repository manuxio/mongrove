import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EXCEL_MAX_CELL_CHARS,
  type JobDocumentError,
  type JobInfo
} from '@shared/types/import-export'
import { useFormat } from '@renderer/lib/i18n'
import { durationParts } from './jobs-model'

/** Text of a document error: "Document 12 (line 13): <message>". */
export function useDocumentErrorText(): (error: JobDocumentError) => string {
  const { t, i18n } = useTranslation('importExport')
  return useCallback(
    (error: JobDocumentError) => {
      const message = error.code && i18n.exists(error.code) ? t(error.code) : error.message
      return error.line === undefined
        ? t('jobs.documentError', { index: error.index, message })
        : t('jobs.documentErrorLine', { index: error.index, line: error.line, message })
    },
    [t, i18n]
  )
}

/** Text of a failed job's error (an i18n code, or MongoDB's own message). */
export function useJobErrorText(): (error: { code: string; message: string }) => string {
  const { t, i18n } = useTranslation()
  return useCallback(
    (error: { code: string; message: string }) =>
      i18n.exists(error.code) ? t(error.code) : error.message,
    [t, i18n]
  )
}

export interface JobTexts {
  /** "Export · CSV" / "Import · JSON". */
  title: string
  /** Namespaces involved, or the file. */
  subject: string
  /** "1,204 documents · 3.1 MB". */
  amounts: string
  /** "4,000 docs/s · about 2 min left" while running. */
  speed: string | null
  /** Outcome of a finished job. */
  outcome: string | null
}

/** The texts of one job row (popover and notifications). */
export function useJobTexts(): (job: JobInfo) => JobTexts {
  const { t } = useTranslation('importExport')
  const { formatNumber, formatBytes } = useFormat()
  const errorText = useJobErrorText()

  const duration = useCallback(
    (seconds: number) => {
      const { value, unit } = durationParts(seconds)
      return formatNumber(value, { style: 'unit', unit, unitDisplay: 'short' })
    },
    [formatNumber]
  )

  return useCallback(
    (job: JobInfo) => {
      const format = t(`format.names.${job.format}`)
      const title =
        job.kind === 'export'
          ? t('jobs.exportTitle', { format })
          : t('jobs.importTitle', { format })
      const [first] = job.namespaces
      const subject =
        job.namespaceCount > 1
          ? t('jobs.namespaces', { first: first ?? '', count: job.namespaceCount - 1 })
          : job.kind === 'import'
            ? t('jobs.importSubject', { namespace: first ?? '', file: job.target })
            : t('jobs.exportSubject', { namespace: first ?? '', file: job.target })
      const { progress } = job
      const amounts = t('jobs.amounts', {
        count: progress.documents,
        documents: formatNumber(progress.documents),
        bytes: formatBytes(progress.bytes)
      })
      let speed: string | null = null
      if (job.state === 'running') {
        const rate = t('jobs.rate', { rate: formatNumber(Math.round(progress.docsPerSecond)) })
        speed =
          progress.etaSeconds === undefined
            ? rate
            : t('jobs.rateEta', { rate, eta: duration(progress.etaSeconds) })
        if (progress.step !== undefined && progress.steps !== undefined && progress.steps > 1) {
          speed = t('jobs.step', {
            step: progress.step,
            steps: progress.steps,
            current: progress.current ?? '',
            rest: speed
          })
        }
      }
      let outcome: string | null = null
      const result = job.result
      if (job.state === 'failed') {
        outcome = job.error
          ? t('jobs.failed', { error: errorText(job.error) })
          : t('jobs.failedPlain')
      } else if (job.state === 'cancelled') {
        outcome = t('jobs.cancelled', { count: progress.documents })
      } else if (job.state === 'done' && result) {
        if (job.kind === 'export') {
          outcome = t('jobs.exported', { count: result.documents, files: result.files.length })
          if ((result.sheets ?? 0) > 1) {
            outcome += ` ${t('jobs.sheets', { count: result.sheets ?? 0 })}`
          }
          if ((result.truncatedCells ?? 0) > 0) {
            outcome += ` ${t('jobs.truncatedCells', {
              count: result.truncatedCells ?? 0,
              limit: formatNumber(EXCEL_MAX_CELL_CHARS)
            })}`
          }
        } else {
          outcome = t('jobs.imported', {
            inserted: result.inserted ?? 0,
            upserted: result.upserted ?? 0,
            modified: result.modified ?? 0,
            failed: result.failed ?? 0
          })
        }
      }
      return { title, subject, amounts, speed, outcome }
    },
    [t, formatNumber, formatBytes, duration, errorText]
  )
}
