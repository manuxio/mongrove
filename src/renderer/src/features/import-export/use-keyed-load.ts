import { useEffect, useState } from 'react'

export type KeyedLoad<T> =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error'; error: unknown }

type Settled<T> = { key: string; ok: true; value: T } | { key: string; ok: false; error: unknown }

/**
 * Loads `load()` whenever `key` changes (null = nothing to load). The result is kept with
 * the key it belongs to, so a stale answer is never shown and no state is set synchronously
 * in the effect: while the stored key differs from the current one, the state is `loading`.
 * `load` is read only when the key changes.
 */
export function useKeyedLoad<T>(key: string | null, load: () => Promise<T>): KeyedLoad<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  useEffect(() => {
    if (key === null) return
    let live = true
    load().then(
      (value) => live && setSettled({ key, ok: true, value }),
      (error: unknown) => live && setSettled({ key, ok: false, error })
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads on key changes only
  }, [key])
  if (key === null) return { state: 'idle' }
  if (!settled || settled.key !== key) return { state: 'loading' }
  return settled.ok
    ? { state: 'ready', value: settled.value }
    : { state: 'error', error: settled.error }
}
