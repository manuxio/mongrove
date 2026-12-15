import { useEffect } from 'react'
import { useTabsStore } from './store'
import { requestCloseTab } from './close-guard'

/** Window-wide tab shortcuts (§3): Ctrl+W closes, Ctrl+Tab / Ctrl+Shift+Tab cycle. */
export function useTabShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const store = useTabsStore.getState()
      if (e.key === 'Tab') {
        if (store.tabs.length === 0) return
        e.preventDefault()
        store.cycleTabs(e.shiftKey ? -1 : 1)
      } else if (e.key.toLowerCase() === 'w' && !e.shiftKey) {
        if (!store.activeTabId) return
        e.preventDefault()
        requestCloseTab(store.activeTabId)
      }
    }
    // Capture phase: editors inside the tab must not swallow these shortcuts.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
