import { useState } from 'react'

/**
 * A key that changes with the shown page, except when the page was read again by
 * auto-refresh (`silent`): the table keeps its expanded cells and its editing state.
 */
export function useViewKey<T extends { silent?: boolean }>(result: T | null): T | null {
  const [key, setKey] = useState(result)
  const [seen, setSeen] = useState(result)
  if (seen !== result) {
    setSeen(result)
    if (!result?.silent || key === null) setKey(result)
  }
  return !result?.silent || key === null ? result : key
}
