import { useState } from 'react'

/**
 * A key that changes with the shown page, except when the page was read again by
 * auto-refresh (`silent`) or grew (`appended`): the table keeps its expanded cells and its editing state.
 */
export function useViewKey<T extends { silent?: boolean; appended?: boolean }>(
  result: T | null
): T | null {
  const [key, setKey] = useState(result)
  const [seen, setSeen] = useState(result)
  const keep = (result?.silent === true || result?.appended === true) && key !== null
  if (seen !== result) {
    setSeen(result)
    if (!keep) setKey(result)
  }
  return keep ? key : result
}
