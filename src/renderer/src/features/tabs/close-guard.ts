import { confirmPendingChanges, guarded } from '../documents/guard'
import { hasPendingChanges } from '../documents/store'
import { useTabsStore } from './store'
import { tabsToClose, type CloseAction } from './tabs-logic'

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

/**
 * Runs a bulk close action chosen on the tab `clickedId` (features/tab-close-actions.md).
 * Each tab to close with pending inline changes is shown in turn and asks the same
 * *Commit / Discard / Cancel* as a single close (changes are committed per tab); Cancel
 * stops the whole action and closes nothing. The tabs then close together, through the
 * same clean-up as a single close. The active tab stays active when it is kept; otherwise
 * the clicked tab becomes active (when kept).
 */
export async function requestCloseTabs(clickedId: string, action: CloseAction): Promise<void> {
  const initial = useTabsStore.getState()
  const ids = tabsToClose(initial.tabs, clickedId, action)
  if (ids.length === 0) return
  const before = initial.activeTabId
  for (const id of ids.filter(hasPendingChanges)) {
    if (!useTabsStore.getState().tabs.some((t) => t.id === id)) continue
    useTabsStore.getState().activateTab(id)
    if (!(await confirmPendingChanges(id, 'close'))) return
  }
  const store = useTabsStore.getState()
  // Questions shown above activated the dirty tabs: go back to the tab active before.
  if (before && !ids.includes(before)) store.activateTab(before)
  useTabsStore.getState().closeTabs(ids, clickedId)
}
