import { useEffect } from 'react'
import { useSettingsDialog } from './dialog-store'

/**
 * Ctrl+, (Cmd+, on macOS) and the app menu's "Settings…" open the Settings window. The menu
 * accelerator and the key handler may both fire; opening twice is harmless.
 */
export function useSettingsShortcut(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== ',' || e.altKey || e.shiftKey) return
      const mac = /mac/i.test(navigator.platform)
      if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return
      e.preventDefault()
      useSettingsDialog.getState().open()
    }
    window.addEventListener('keydown', onKeyDown, true)
    const unsubscribe = window.api.app.onOpenSettings(() => useSettingsDialog.getState().open())
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      unsubscribe()
    }
  }, [])
}
