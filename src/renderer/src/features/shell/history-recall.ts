/**
 * SmartShell history recall (features/smartshell.md, "History"): ↑ / ↓ in the editor and the
 * Ctrl+R search, over the `shell` entries of the query history. Pure helpers, no React or IPC.
 */
import type { HistoryEntry } from '@shared/types/history'

/**
 * The code of a connection's shell runs, newest first, without repeats (a run of the same
 * code again moves it to the front, as in a terminal).
 */
export function shellHistoryTexts(
  entries: readonly HistoryEntry[],
  connectionId: string
): string[] {
  const seen = new Set<string>()
  const texts: string[] = []
  for (const entry of entries) {
    if (entry.type !== 'shell' || entry.connectionId !== connectionId) continue
    const text = entry.text
    if (text === null || text.trim() === '' || seen.has(text)) continue
    seen.add(text)
    texts.push(text)
  }
  return texts
}

/**
 * Where ↑ / ↓ are in the history of a tab. `index` -1 is the draft (the text typed before
 * navigating); 0 is the newest entry. The list is fixed when the navigation starts, so runs
 * recorded meanwhile do not shift it.
 */
export interface RecallState {
  index: number
  draft: string
  entries: readonly string[]
}

export const NO_RECALL: RecallState = { index: -1, draft: '', entries: [] }

export interface RecallStep {
  state: RecallState
  /** The text to put in the editor; null = nothing to do (no older / newer entry). */
  text: string | null
}

/**
 * One ↑ (`previous`, older) or ↓ (`next`, newer) step. `current` is the editor text and
 * `load` gives the history when a navigation starts. Going past the newest entry brings the
 * draft back, like a terminal.
 */
export function recallStep(
  state: RecallState,
  direction: 'previous' | 'next',
  current: string,
  load: () => readonly string[]
): RecallStep {
  if (direction === 'previous') {
    const starting = state.index === -1
    const entries = starting ? load() : state.entries
    const index = state.index + 1
    const text = entries[index]
    if (text === undefined) return { state, text: null }
    return { state: { index, draft: starting ? current : state.draft, entries }, text }
  }
  if (state.index === -1) return { state, text: null }
  const index = state.index - 1
  if (index === -1) return { state: NO_RECALL, text: state.draft }
  return { state: { ...state, index }, text: state.entries[index] ?? state.draft }
}

/** Ctrl+R: the entries containing every word of `search` (case-insensitive), newest first. */
export function searchShellHistory(texts: readonly string[], search: string): string[] {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...texts]
  return texts.filter((text) => {
    const lower = text.toLowerCase()
    return terms.every((term) => lower.includes(term))
  })
}
