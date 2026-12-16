import { useCallback, useEffect, useRef, useState } from 'react'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'

export type Load<T> =
  | { state: 'loading'; previous: T | null }
  | { state: 'ready'; data: T }
  | { state: 'error'; error: ErrorInfo }

/** The data to show: the loaded value, or the previous one while reloading. */
export function loadedData<T>(load: Load<T>): T | null {
  return load.state === 'ready' ? load.data : load.state === 'loading' ? load.previous : null
}

type Fetch<T> = () => Promise<T>

/**
 * Runs `fetch` when mounted and whenever it changes (pass a memoised function); `reload`
 * fetches again. Late answers of an older request are dropped and the previous value stays
 * visible while loading.
 */
export function useLoad<T>(fetch: Fetch<T>): { load: Load<T>; reload: () => Promise<void> } {
  // The state remembers which fetch it belongs to: a new fetch shows as loading at once.
  const [current, setCurrent] = useState<{ source: Fetch<T> | null; load: Load<T> }>({
    source: null,
    load: { state: 'loading', previous: null }
  })
  const generation = useRef(0)

  const run = useCallback((): Promise<void> => {
    const id = ++generation.current
    return fetch().then(
      (data) => {
        if (id === generation.current) setCurrent({ source: fetch, load: { state: 'ready', data } })
      },
      (error: unknown) => {
        if (id === generation.current) {
          setCurrent({ source: fetch, load: { state: 'error', error: toErrorInfo(error) } })
        }
      }
    )
  }, [fetch])

  useEffect(() => {
    void run()
  }, [run])

  const reload = useCallback((): Promise<void> => {
    setCurrent((previous) => ({
      source: fetch,
      load: { state: 'loading', previous: loadedData(previous.load) }
    }))
    return run()
  }, [fetch, run])

  const load: Load<T> =
    current.source === fetch
      ? current.load
      : { state: 'loading', previous: loadedData(current.load) }
  return { load, reload }
}
