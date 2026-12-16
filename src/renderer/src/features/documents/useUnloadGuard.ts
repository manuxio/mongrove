import { useEffect } from 'react'
import { useTabsStore } from '../tabs/store'
import { hasPendingChanges } from './store'

/** True when any tab of this window has uncommitted inline changes. */
export function windowHasPendingChanges(): boolean {
  return useTabsStore.getState().tabs.some((tab) => hasPendingChanges(tab.id))
}

/**
 * Asks before the window (desktop) or the browser tab (server mode) closes or reloads while
 * a tab has uncommitted changes. The browser shows its own prompt; in Electron the main
 * process shows a native dialog on `will-prevent-unload`.
 */
export function useUnloadGuard(): void {
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!windowHasPendingChanges()) return
      event.preventDefault()
      // Still required by some browsers to show the prompt.
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])
}
