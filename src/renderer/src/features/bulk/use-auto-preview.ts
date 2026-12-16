import { useEffect, useRef, useState } from 'react'
import { fromIpc } from '@shared/bson-serialize'
import type { BulkKind, BulkPreviewResponse, BulkSampleOrder } from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { randomId } from '@renderer/lib/random-id'
import { toOperationError } from '../query/actions'
import type { OperationError } from '../query/state'
import { toPreviewSamples, type PreviewSample } from './preview-model'

/** Pause after the last edit before the preview runs. */
export const PREVIEW_DELAY_MS = 600

export interface PreviewInput {
  kind: BulkKind
  filter: string
  /** Update text; ignored for deletes. */
  update: string
  sampleOrder: BulkSampleOrder
}

/** Identity of the inputs a preview was computed for (a change of any makes it stale). */
export function previewKey(input: PreviewInput): string {
  return JSON.stringify(
    input.kind === 'update'
      ? [input.kind, input.filter, input.update, input.sampleOrder]
      : [input.kind, input.filter, input.sampleOrder]
  )
}

export type PreviewState =
  | { status: 'idle' }
  | { status: 'running'; key: string; last: PreviewDone | null }
  | PreviewDone
  | { status: 'error'; key: string; error: OperationError }

export interface PreviewDone {
  status: 'done'
  key: string
  response: BulkPreviewResponse
  samples: PreviewSample[]
}

/**
 * The preview of the editor (features/bulk-changes.md, "Preview"): runs 600 ms after valid
 * inputs stop changing, or at once when `refresh` changes; a newer run cancels the older.
 * `input` null (invalid filter or change, run in progress) keeps the last result.
 */
export function useAutoPreview(
  target: CollectionRef,
  input: PreviewInput | null,
  refresh: number,
  maxTimeMS: number | undefined
): PreviewState {
  const [state, setState] = useState<PreviewState>({ status: 'idle' })
  const { connectionId, database, collection } = target
  const key = input ? previewKey(input) : null
  const lastRefresh = useRef(refresh)

  useEffect(() => {
    if (!key || !input) return
    // The refresh button runs at once; edits wait for a pause.
    const immediate = refresh !== lastRefresh.current
    lastRefresh.current = refresh
    let active = true
    let operationId: string | null = null
    const timer = window.setTimeout(
      () => {
        const id = randomId()
        operationId = id
        setState((previous) => ({
          status: 'running',
          key,
          last:
            previous.status === 'done'
              ? previous
              : previous.status === 'running'
                ? previous.last
                : null
        }))
        window.api.bulk
          .preview({
            connectionId,
            database,
            collection,
            operationId: id,
            kind: input.kind,
            filter: input.filter,
            ...(input.kind === 'update' ? { update: input.update } : {}),
            sampleOrder: input.sampleOrder,
            ...(maxTimeMS !== undefined ? { maxTimeMS } : {})
          })
          .then((response) => {
            if (!active) return
            const samples = toPreviewSamples(
              fromIpc<{ before: unknown; after: unknown }[]>(response.samples),
              response.sampleErrors
            )
            setState({ status: 'done', key, response, samples })
          })
          .catch((error: unknown) => {
            if (active) setState({ status: 'error', key, error: toOperationError(error) })
          })
          .finally(() => {
            if (operationId === id) operationId = null
          })
      },
      immediate ? 0 : PREVIEW_DELAY_MS
    )
    return () => {
      active = false
      window.clearTimeout(timer)
      if (operationId) window.api.bulk.cancel(operationId).catch(() => undefined)
    }
    // `input` is described by `key`; `refresh` forces a run with the same key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refresh, connectionId, database, collection, maxTimeMS])

  return state
}
