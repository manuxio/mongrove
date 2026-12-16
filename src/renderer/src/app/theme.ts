import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_SETTINGS,
  type AccentId,
  type Settings,
  type SettingsPatch,
  type ThemeSetting,
  type UiScale
} from '@shared/types/settings'
import { accentCss } from './accents'
import { applyCodeFont } from './code-font'
import { applyDensity } from './density'

const DARK_QUERY = '(prefers-color-scheme: dark)'

type AppearanceSettings = Pick<
  Settings,
  'theme' | 'accent' | 'uiScale' | 'density' | 'codeFont' | 'codeFontSize'
>

/** Applies density and code font (DOM writes only, so repeating them is harmless). */
function applyDisplay(settings: AppearanceSettings): void {
  applyDensity(settings.density)
  applyCodeFont(settings.codeFont, settings.codeFontSize)
}

/** The subset of the preload settings API the theme needs. */
interface SettingsApi {
  get(): Promise<AppearanceSettings>
  set(patch: SettingsPatch): Promise<unknown>
  onChanged(cb: (settings: AppearanceSettings) => void): () => void
}

const ACCENT_STYLE_ID = 'mg-accent'

/**
 * Applies an accent preset: overrides the accent tokens of styles.css (both themes) with a
 * <style> element in <head>, so switching theme or preset needs no other work.
 */
export function applyAccent(id: AccentId): void {
  let style = document.getElementById(ACCENT_STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = ACCENT_STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = accentCss(id)
}

/** Root font size per interface text size: 12, 13 (default) and 14 px for `text-ui`. */
export const UI_SCALE_ROOT_FONT_SIZE: Record<UiScale, string> = {
  small: `${(12 / 13) * 100}%`,
  default: '100%',
  large: `${(14 / 13) * 100}%`
}

/** Applies the interface text size: every rem-based size and spacing follows it. */
export function applyUiScale(scale: UiScale): void {
  document.documentElement.style.setProperty('--mg-root-font-size', UI_SCALE_ROOT_FONT_SIZE[scale])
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
 * Keeps <html> in sync with the appearance stored in settings (theme, accent colour,
 * interface text size, density, code font): reads it at start-up and follows changes made anywhere (Settings
 * window, other windows), live.
 */
export function useThemeSync(): ThemeState {
  const [setting, setSetting] = useState<ThemeSetting>('system')
  const [isDark, setIsDark] = useState(false)
  const [accent, setAccent] = useState<AccentId>(DEFAULT_SETTINGS.accent)
  const [uiScale, setUiScale] = useState<UiScale>(DEFAULT_SETTINGS.uiScale)

  useEffect(() => {
    applyTheme(setting, setIsDark)
  }, [setting])

  useEffect(() => {
    applyAccent(accent)
  }, [accent])

  useEffect(() => {
    applyUiScale(uiScale)
  }, [uiScale])

  useEffect(() => {
    const api = getSettingsApi()
    if (!api) return
    let active = true
    api
      .get()
      .then((s) => {
        if (!active) return
        setSetting(s.theme)
        setAccent(s.accent)
        setUiScale(s.uiScale)
        applyDisplay(s)
      })
      .catch(() => {
        // Keep the 'system' default if settings cannot be read.
      })
    const unsubscribe = api.onChanged((s) => {
      setSetting(s.theme)
      setAccent(s.accent)
      setUiScale(s.uiScale)
      applyDisplay(s)
    })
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
