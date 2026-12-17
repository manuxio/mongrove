import { useCallback, useEffect, useRef, useState } from 'react'
import type { CollectionRef } from '@shared/types/explorer'
import type { ListIndexDetailsResponse } from '@shared/types/indexes'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { useExplorerStore } from '../explorer/store'
import { loadKeys } from '../explorer/tree-model'

export type IndexesLoad =
  | { state: 'loading'; previous: ListIndexDetailsResponse | null }
  | { state: 'ready'; data: ListIndexDetailsResponse }
  | { state: 'error'; error: ErrorInfo }

/** While a build is in progress, the list is fetched again this often (quietly). */
export const BUILD_POLL_MS = 2000

/**
 * Loads the indexes of a collection when mounted; `reload` fetches them again (late answers
 * of an older request are dropped). The previous list stays visible while reloading. While
 * index builds are in progress the list is refreshed every `BUILD_POLL_MS`, without the
 * loading state; when the last build ends, the tree's *Indexes (N)* node is reloaded too.
 */
export function useIndexes(ref: CollectionRef): {
  load: IndexesLoad
  reload: () => Promise<void>
} {
  const { connectionId, database, collection } = ref
  const [load, setLoad] = useState<IndexesLoad>({ state: 'loading', previous: null })
  const generation = useRef(0)

  /** Fetches the list; only the answer of the latest request is kept. */
  const fetchList = useCallback((): Promise<void> => {
    const current = ++generation.current
    return window.api.indexes.list({ connectionId, database, collection }).then(
      (data) => {
        if (current === generation.current) setLoad({ state: 'ready', data })
      },
      (error: unknown) => {
        if (current === generation.current) setLoad({ state: 'error', error: toErrorInfo(error) })
      }
    )
  }, [connectionId, database, collection])

  const reload = useCallback((): Promise<void> => {
    setLoad((previous) => ({
      state: 'loading',
      previous:
        previous.state === 'ready'
          ? previous.data
          : previous.state === 'loading'
            ? previous.previous
            : null
    }))
    return fetchList()
  }, [fetchList])

  // The initial state is already `loading`.
  useEffect(() => {
    void fetchList()
  }, [fetchList])

  const building = load.state === 'ready' && load.data.builds.length > 0
  const wasBuilding = useRef(false)
  useEffect(() => {
    if (load.state !== 'ready') return
    if (wasBuilding.current && !building) refreshTreeIndexes({ connectionId, database, collection })
    wasBuilding.current = building
    if (!building) return
    const timer = setTimeout(() => void fetchList(), BUILD_POLL_MS)
    return () => clearTimeout(timer)
  }, [building, load, fetchList, connectionId, database, collection])

  return { load, reload }
}

/** Reloads the collection's *Indexes (N)* node of the tree (its count and children). */
export function refreshTreeIndexes(ref: CollectionRef): void {
  void useExplorerStore.getState().load(loadKeys.indexes(ref))
}
