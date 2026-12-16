/**
 * The *Commit / Discard / Cancel* question asked before an action that would lose pending
 * inline changes (change page, run, refresh, lock, close the tab, move it to another window). The question is shown by
 * `PendingGuardDialog`, mounted once per window.
 */
import { create } from 'zustand'
import { hasPendingChanges } from './store'

export type GuardReason = 'navigate' | 'lock' | 'close' | 'move'

export interface GuardRequest {
  tabId: string
  reason: GuardReason
  /** true: go on (changes committed or discarded); false: stay. */
  resolve: (proceed: boolean) => void
}

interface GuardStore {
  request: GuardRequest | null
}

export const useGuardStore = create<GuardStore>()(() => ({ request: null }))

/**
 * Resolves true at once when the tab has no pending changes; otherwise asks, and resolves
 * true once they are committed or discarded, false on Cancel.
 */
export function confirmPendingChanges(tabId: string, reason: GuardReason): Promise<boolean> {
  if (!hasPendingChanges(tabId)) return Promise.resolve(true)
  // One question at a time: a second action while it is open is simply not done.
  if (useGuardStore.getState().request) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    useGuardStore.setState({
      request: {
        tabId,
        reason,
        resolve: (proceed) => {
          useGuardStore.setState({ request: null })
          resolve(proceed)
        }
      }
    })
  })
}

/** Runs `action` once the pending changes of the tab are dealt with. */
export function guarded(tabId: string, reason: GuardReason, action: () => void): void {
  void confirmPendingChanges(tabId, reason).then((proceed) => {
    if (proceed) action()
  })
}
