import { useEffect, useMemo, useState } from 'react'
import { fromIpc } from '@shared/bson-serialize'
import { summarizeFile, type GridFsFileSummary } from '@shared/gridfs/file-info'
import type { BucketRef, GridFsStats } from '@shared/types/gridfs'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { fileKey, type GridFsTabState } from './state'

/** A file of the list: its document (BSON values) and display values. */
export interface GridFsFile extends GridFsFileSummary {
  key: string
  document: Record<string, unknown>
}

export interface GridFsPage {
  files: GridFsFile[]
  firstIndex: number
  hasMore: boolean
}

export type GridFsLoad =
  | { state: 'loading'; previous: GridFsPage | null }
  | { state: 'ready'; data: GridFsPage }
  | { state: 'error'; error: ErrorInfo }

function toFiles(documents: unknown): GridFsFile[] {
  if (!Array.isArray(documents)) return []
  return documents.flatMap((document: unknown) => {
    const summary = summarizeFile(document)
    if (!summary) return []
    return [{ ...summary, key: fileKey(summary.id), document: document as Record<string, unknown> }]
  })
}

/**
 * Loads the page of files for the tab's applied search, sort and page, and counts the
 * matching files (after each search). Late answers of older requests are dropped. The
 * previous page stays visible while loading.
 */
export function useGridFsFiles(
  ref: BucketRef,
  state: GridFsTabState
): { load: GridFsLoad; count: number | null; stats: GridFsStats | null } {
  const { connectionId, database, bucket } = ref
  const { filter, sort, page, pageSize, reload } = state
  const request = useMemo(
    () => ({ connectionId, database, bucket, filter, sort, page, pageSize }),
    [connectionId, database, bucket, filter, sort, page, pageSize]
  )
  const listKey = JSON.stringify([request, reload])
  const countKey = JSON.stringify([connectionId, database, bucket, filter, reload])
  // The answer for a key; a different key means a request is running.
  const [listed, setListed] = useState<{ key: string; load: GridFsLoad } | null>(null)
  const [lastPage, setLastPage] = useState<GridFsPage | null>(null)
  const [count, setCount] = useState<{ key: string; value: number | null } | null>(null)
  const [stats, setStats] = useState<GridFsStats | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api.gridfs.list(request).then(
      (response) => {
        if (cancelled) return
        const data: GridFsPage = {
          files: toFiles(fromIpc(response.files)),
          firstIndex: response.firstIndex,
          hasMore: response.hasMore
        }
        setListed({ key: listKey, load: { state: 'ready', data } })
        setLastPage(data)
      },
      (error: unknown) => {
        if (!cancelled) {
          setListed({ key: listKey, load: { state: 'error', error: toErrorInfo(error) } })
        }
      }
    )
    return () => {
      cancelled = true
    }
    // `listKey` covers `request` and `reload`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey])

  const load: GridFsLoad =
    listed?.key === listKey ? listed.load : { state: 'loading', previous: lastPage }

  // The count follows the search (not the page nor the sort).
  useEffect(() => {
    let cancelled = false
    window.api.gridfs.count({ connectionId, database, bucket, filter }).then(
      (response) => {
        if (!cancelled) setCount({ key: countKey, value: response.count })
      },
      () => {
        if (!cancelled) setCount({ key: countKey, value: null })
      }
    )
    return () => {
      cancelled = true
    }
    // `countKey` covers the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countKey])

  // Totals of the bucket: on open and after each reload.
  useEffect(() => {
    let cancelled = false
    window.api.gridfs.stats({ connectionId, database, bucket }).then(
      (value) => {
        if (!cancelled) setStats(value)
      },
      () => {
        if (!cancelled) setStats(null)
      }
    )
    return () => {
      cancelled = true
    }
  }, [connectionId, database, bucket, reload])

  return { load, count: count?.key === countKey ? count.value : null, stats }
}
