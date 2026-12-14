import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

const isDark = (): boolean => document.documentElement.classList.contains('dark')

/** Whether the dark theme is shown (follows the `dark` class on <html>, see app/theme.ts). */
export function useIsDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, isDark)
}
