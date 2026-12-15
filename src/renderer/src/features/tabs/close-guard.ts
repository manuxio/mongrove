import { guarded } from '../documents/guard'
import { hasPendingChanges } from '../documents/store'
import { useTabsStore } from './store'

/**
 * Closes a tab as the user asked (close button, middle click, Ctrl+W): a tab with pending
 * inline changes is shown first and asks *Commit / Discard / Cancel*.
 */
export function requestCloseTab(id: string): void {
  const store = useTabsStore.getState()
  if (!hasPendingChanges(id)) {
    store.closeTab(id)
    return
  }
  store.activateTab(id)
  guarded(id, 'close', () => useTabsStore.getState().closeTab(id))
}
