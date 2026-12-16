import { useCallback, useState } from 'react'

function readStored(key: string, fallback: number): number {
  try {
    const value = Number(window.localStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? value : fallback
  } catch {
    return fallback
  }
}

/**
 * A panel size in pixels, persisted in localStorage under `key` (layout preference shared by
 * every window and tab). Values below `min` are raised to it; the caller clamps the upper
 * bound, which usually depends on the space available.
 */
export function usePersistedSize(
  key: string,
  fallback: number,
  min: number
): [number, (size: number) => void] {
  const [size, setSizeState] = useState(() => Math.max(min, readStored(key, fallback)))

  const setSize = useCallback(
    (next: number) => {
      const value = Math.max(min, Math.round(next))
      setSizeState(value)
      try {
        window.localStorage.setItem(key, String(value))
      } catch {
        // Storage unavailable: the size still applies for this session.
      }
    },
    [key, min]
  )

  return [size, setSize]
}
