/**
 * Running a confirmed bulk change (features/bulk-changes.md, "Running and the result"):
 * the optional backup, then one updateMany / deleteMany or a batched run with progress
 * polling, Stop, the history entry and the tab reload.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { bulkShellCode } from '@shared/bulk/builder'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type {
  BulkDeleteResponse,
  BulkKind,
  BulkProgress,
  BulkUpdateResponse
} from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { randomId } from '@renderer/lib/random-id'
import { isServerMode } from '@renderer/platform/mode'
import { startDownload } from '@renderer/platform/transfers'
import { recordHistory } from '../history/record'
import { toOperationError } from '../query/actions'
import type { OperationError } from '../query/state'

/** How often a batched run's progress is read. */
export const PROGRESS_POLL_MS = 500

export interface BackupInfo {
  documents: number
  /** Desktop: the file written. */
  path?: string
  /** Server mode: the downloaded file's name. */
  fileName?: string
}

export type RunOutcome =
  | { kind: 'updated'; response: BulkUpdateResponse; backup: BackupInfo | null }
  | { kind: 'deleted'; response: BulkDeleteResponse; backup: BackupInfo | null }
  | { kind: 'cancelled'; backup: BackupInfo | null }

export type RunPhase = 'idle' | 'backup' | 'running' | 'done'

export interface RunRequest {
  kind: BulkKind
  target: CollectionRef
  filter: string
  /** Update text (updates only). */
  update: string
  confirmName?: string
  /** Batched run; absent = a single operation. */
  batchSize?: number
  backup: boolean
}

export interface BulkRun {
  phase: RunPhase
  progress: BulkProgress | null
  outcome: RunOutcome | null
  error: OperationError | null
  start: (request: RunRequest) => Promise<void>
  stop: () => void
}

/** `orders-backup-2026-12-16T10-30-00.json`. */
export function backupFileName(collection: string, now = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/:/g, '-')
  const safe = collection.replace(/[\\/:*?"<>|]/g, '_')
  return `${safe}-backup-${stamp}.json`
}

export function useBulkRun(onChanged: () => void): BulkRun {
  const [phase, setPhase] = useState<RunPhase>('idle')
  const [progress, setProgress] = useState<BulkProgress | null>(null)
  const [outcome, setOutcome] = useState<RunOutcome | null>(null)
  const [error, setError] = useState<OperationError | null>(null)
  const operation = useRef<string | null>(null)

  const stop = useCallback(() => {
    const id = operation.current
    if (id) window.api.bulk.cancel(id).catch(() => undefined)
  }, [])

  // Closing the editor stops whatever is still running.
  useEffect(() => stop, [stop])

  const start = useCallback(
    async (request: RunRequest): Promise<void> => {
      const { target, kind } = request
      setError(null)
      setProgress(null)
      let backup: BackupInfo | null = null
      const started = performance.now()
      const text = bulkShellCode(kind, target.collection, request.filter, request.update)
      const record = (resultCount: number | null, failure: OperationError | null): void => {
        void recordHistory({
          type: 'bulk',
          connectionId: target.connectionId,
          database: target.database,
          collection: target.collection,
          text,
          durationMs: Math.round(performance.now() - started),
          resultCount,
          error: failure ? { code: failure.code, message: failure.message } : null
        })
      }

      if (request.backup) {
        const fileName = backupFileName(target.collection)
        const server = isServerMode()
        let path: string | null = null
        if (!server) {
          path = await window.api.dialog.saveFile({ defaultName: fileName, format: 'json' })
          // Cancelling the save dialog cancels the change.
          if (path === null) return
        }
        const id = randomId()
        operation.current = id
        setPhase('backup')
        try {
          const response = await window.api.bulk.backup({
            ...target,
            operationId: id,
            filter: request.filter,
            ...(server ? { fileName } : { path: path ?? '' })
          })
          if (response.download) startDownload(response.download.token, response.download.fileName)
          backup = {
            documents: response.documents,
            ...(response.path ? { path: response.path } : {}),
            ...(response.download ? { fileName: response.download.fileName } : {})
          }
        } catch (caught) {
          operation.current = null
          const failure = toOperationError(caught)
          if (failure.code === QUERY_ERROR_CODES.cancelled) {
            setPhase('idle')
            return
          }
          setError(failure)
          setPhase('idle')
          return
        }
      }

      const id = randomId()
      operation.current = id
      setPhase('running')
      const batch = request.batchSize !== undefined ? { batchSize: request.batchSize } : {}
      const confirm = request.confirmName !== undefined ? { confirmName: request.confirmName } : {}
      const poll =
        request.batchSize !== undefined
          ? window.setInterval(() => {
              window.api.bulk
                .progress(id)
                .then((next) => {
                  if (next && operation.current === id) setProgress(next)
                })
                .catch(() => undefined)
            }, PROGRESS_POLL_MS)
          : null
      try {
        if (kind === 'update') {
          const response = await window.api.bulk.update({
            ...target,
            operationId: id,
            filter: request.filter,
            update: request.update,
            ...batch,
            ...confirm
          })
          setOutcome({ kind: 'updated', response, backup })
          record(response.modifiedCount, null)
        } else {
          const response = await window.api.bulk.delete({
            ...target,
            operationId: id,
            filter: request.filter,
            ...batch,
            ...confirm
          })
          setOutcome({ kind: 'deleted', response, backup })
          record(response.deletedCount, null)
        }
        setPhase('done')
        onChanged()
      } catch (caught) {
        const failure = toOperationError(caught)
        record(null, failure)
        if (failure.code === QUERY_ERROR_CODES.cancelled) {
          // Part of the documents may have changed already.
          setOutcome({ kind: 'cancelled', backup })
          setPhase('done')
          onChanged()
        } else {
          setError(failure)
          setPhase('idle')
        }
      } finally {
        if (poll !== null) window.clearInterval(poll)
        operation.current = null
      }
    },
    [onChanged]
  )

  return { phase, progress, outcome, error, start, stop }
}
