import { useCallback, useState } from 'react'

const STORAGE_KEY = 'mongrove.layout.sidebarWidth'
export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 560
const SIDEBAR_DEFAULT = 280

function clamp(width: number): number {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)))
}

function readStored(): number {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY))
    return Number.isFinite(value) && value > 0 ? clamp(value) : SIDEBAR_DEFAULT
  } catch {
    return SIDEBAR_DEFAULT
  }
}

/** Sidebar width in pixels, clamped and persisted in localStorage. */
export function useSidebarWidth(): [number, (width: number) => void] {
  const [width, setWidthState] = useState(readStored)

  const setWidth = useCallback((next: number) => {
    const clamped = clamp(next)
    setWidthState(clamped)
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped))
    } catch {
      // Storage unavailable: the width still applies for this session.
    }
  }, [])

  return [width, setWidth]
}
