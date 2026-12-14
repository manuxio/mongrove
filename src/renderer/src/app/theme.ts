import { useCallback, useEffect, useState } from 'react'
import type { Settings, ThemeSetting } from '@shared/types/settings'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** The subset of the preload settings API the theme needs. */
interface SettingsApi {
  get(): Promise<Pick<Settings, 'theme'>>
  set(patch: Partial<Settings>): Promise<unknown>
  onChanged(cb: (settings: Pick<Settings, 'theme'>) => void): () => void
}

/**
 * Returns `window.api.settings` when the preload exposed it, `undefined` otherwise
 * (unit tests, Storybook-like previews, or a preload not yet loaded).
 */
function getSettingsApi(): SettingsApi | undefined {
  const w = window as unknown as { api?: { settings?: SettingsApi } }
  return w.api?.settings
}

let stopSystemListener: (() => void) | null = null

function setDarkClass(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark)
}

/**
 * Applies a theme setting to <html>. With 'system' it follows the OS preference
 * and keeps following it until another setting is applied.
 * `onResolved` is called with the effective mode now and on every OS change.
 */
export function applyTheme(setting: ThemeSetting, onResolved?: (dark: boolean) => void): void {
  stopSystemListener?.()
  stopSystemListener = null

  if (setting !== 'system') {
    const dark = setting === 'dark'
    setDarkClass(dark)
    onResolved?.(dark)
    return
  }

  const media = typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null
  const update = (dark: boolean): void => {
    setDarkClass(dark)
    onResolved?.(dark)
  }
  update(media?.matches ?? false)
  if (!media) return

  const listener = (event: MediaQueryListEvent): void => update(event.matches)
  media.addEventListener('change', listener)
  stopSystemListener = () => media.removeEventListener('change', listener)
}

export interface ThemeState {
  /** The user's setting. */
  setting: ThemeSetting
  /** Whether the dark theme is currently shown. */
  isDark: boolean
  /** Saves a new theme setting (through settings when available). */
  setTheme: (setting: ThemeSetting) => void
}

/**
 * Keeps <html> in sync with the theme stored in settings: reads it at start-up
 * and follows changes made anywhere (Settings dialog, other windows).
 */
export function useThemeSync(): ThemeState {
  const [setting, setSetting] = useState<ThemeSetting>('system')
  const [isDark, setIsDark] = useState(false)

  useEffect(() => {
    applyTheme(setting, setIsDark)
  }, [setting])

  useEffect(() => {
    const api = getSettingsApi()
    if (!api) return
    let active = true
    api
      .get()
      .then((s) => {
        if (active) setSetting(s.theme)
      })
      .catch(() => {
        // Keep the 'system' default if settings cannot be read.
      })
    const unsubscribe = api.onChanged((s) => setSetting(s.theme))
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(
    () => () => {
      stopSystemListener?.()
      stopSystemListener = null
    },
    []
  )

  const setTheme = useCallback((next: ThemeSetting) => {
    // Apply immediately; onChanged will confirm the saved value.
    setSetting(next)
    getSettingsApi()
      ?.set({ theme: next })
      .catch(() => {
        // The setting stays applied for this session even if saving fails.
      })
  }, [])

  return { setting, isDark, setTheme }
}
