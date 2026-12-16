import { useEffect } from 'react'
import { ErrorBoundary } from '@renderer/components/ui/ErrorBoundary'
import { useLibraryStore } from '../library/library-store'
import { useHistoryStore } from './history-store'
import { HistoryPanel } from './HistoryPanel'

/** Ctrl+H toggles the docked history panel (PROJECT.md §7). */
function useHistoryShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
      if (event.key.toLowerCase() !== 'h') return
      event.preventDefault()
      useHistoryStore.getState().togglePanel()
    }
    // Capture phase: editors and fields must not swallow the shortcut.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}

/**
 * Right side of the window: the docked query history panel when open. Also loads the
 * history and the saved queries of this window (features/query-history.md).
 */
export function HistoryDock(): React.JSX.Element | null {
  useHistoryShortcut()
  useEffect(() => {
    void useHistoryStore.getState().init()
    void useLibraryStore.getState().init()
  }, [])
  const open = useHistoryStore((s) => s.panelOpen)
  if (!open) return null
  return (
    <ErrorBoundary>
      <HistoryPanel />
    </ErrorBoundary>
  )
}
