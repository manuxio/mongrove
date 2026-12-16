import { useEffect, useState } from 'react'
import type { CollectionRef } from '@shared/types/explorer'
import { randomId } from '@renderer/lib/random-id'
import { toOperationError } from '../query/actions'

/** Live count of the Documents step (features/bulk-changes.md, "1 · Documents"). */
export type LiveCount =
  | { status: 'idle' }
  | { status: 'counting' }
  | { status: 'done'; count: number; emptyFilter: boolean }
  | { status: 'error'; message: string | null }

/** Pause in typing before counting. */
export const COUNT_DELAY_MS = 400

/**
 * Counts the documents matching `filter` 400 ms after it stops changing; a newer filter
 * cancels the running count. `enabled` false (invalid filter, run in progress) stops it.
 */
export function useLiveCount(
  target: CollectionRef,
  filter: string,
  enabled: boolean,
  maxTimeMS: number | undefined
): LiveCount {
  const [count, setCount] = useState<LiveCount>({ status: 'idle' })
  const { connectionId, database, collection } = target

  useEffect(() => {
    if (!enabled) return
    let operationId: string | null = null
    let active = true
    const timer = window.setTimeout(() => {
      operationId = randomId()
      const id = operationId
      setCount({ status: 'counting' })
      window.api.bulk
        .count({
          connectionId,
          database,
          collection,
          operationId: id,
          filter,
          ...(maxTimeMS !== undefined ? { maxTimeMS } : {})
        })
        .then((response) => {
          if (active) {
            setCount({ status: 'done', count: response.count, emptyFilter: response.emptyFilter })
          }
        })
        .catch((error: unknown) => {
          if (active) setCount({ status: 'error', message: toOperationError(error).message })
        })
        .finally(() => {
          if (operationId === id) operationId = null
        })
    }, COUNT_DELAY_MS)
    return () => {
      active = false
      window.clearTimeout(timer)
      if (operationId) window.api.bulk.cancel(operationId).catch(() => undefined)
    }
  }, [connectionId, database, collection, filter, enabled, maxTimeMS])

  return enabled ? count : { status: 'idle' }
}
