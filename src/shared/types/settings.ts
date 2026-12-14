import type { LanguageCode } from '../locales/languages'

export type LanguageSetting = 'system' | LanguageCode
export type ThemeSetting = 'system' | 'light' | 'dark'

/** User settings persisted by main in userData/settings.json. */
export interface Settings {
  language: LanguageSetting
  theme: ThemeSetting
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system'
}

export interface AppInfo {
  version: string
  platform: 'win32' | 'darwin' | 'linux' | string
  /** Locale reported by the OS, e.g. "it-IT". */
  systemLocale: string
}
