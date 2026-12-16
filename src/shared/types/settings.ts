import type { CurrentUser } from './auth'
import type { CopyFormat } from './documents'
import { DEFAULT_HISTORY_LIMIT } from './history'
import type { LanguageCode } from '../locales/languages'

export type LanguageSetting = 'system' | LanguageCode
export type ThemeSetting = 'system' | 'light' | 'dark'

/** Accent colour presets (values per theme live in the renderer, app/accents.ts). */
export const ACCENT_IDS = [
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
  'orange',
  'amber'
] as const
export type AccentId = (typeof ACCENT_IDS)[number]

/** Interface text size: small 12 px, default 13 px, large 14 px. */
export const UI_SCALES = ['small', 'default', 'large'] as const
export type UiScale = (typeof UI_SCALES)[number]

export const RESULTS_VIEWS = ['tree', 'table'] as const
export type ResultsView = (typeof RESULTS_VIEWS)[number]

export const PAGE_SIZES = [10, 20, 50, 100, 200, 500, 1000] as const
export type PageSize = (typeof PAGE_SIZES)[number]

/** Query timeout choices in milliseconds; 0 means no timeout (no maxTimeMS sent). */
export const QUERY_TIMEOUTS_MS = [0, 5000, 15000, 30000, 60000, 120000, 300000] as const

export interface QuerySettings {
  /** Results view of new query tabs. */
  defaultView: ResultsView
  /** Documents per page of new query tabs. */
  pageSize: PageSize
  /** Default `maxTimeMS` for queries; 0 = none. One of QUERY_TIMEOUTS_MS. */
  defaultTimeoutMs: number
  /** Count all matching documents in the background after a find. */
  countInBackground: boolean
  /** Text format of copied documents (features/document-editing.md, "Copy"). */
  copyFormat: CopyFormat
  /** Query history entries kept (features/query-history.md). One of HISTORY_LIMITS. */
  historyLimit: number
}

export const RESTORE_TABS_MODES = ['ask', 'always', 'never'] as const
export type RestoreTabsMode = (typeof RESTORE_TABS_MODES)[number]

export interface ReconnectSettings {
  /** What to do with the remembered tabs of a connection when it reconnects. */
  restoreTabs: RestoreTabsMode
}

/** User settings persisted by main in userData/settings.json. */
export interface Settings {
  language: LanguageSetting
  theme: ThemeSetting
  accent: AccentId
  uiScale: UiScale
  query: QuerySettings
  reconnect: ReconnectSettings
}

/**
 * A settings patch: top-level fields replace the current value, nested groups (`query`,
 * `reconnect`) are merged field by field.
 */
export type SettingsPatch = Partial<
  Omit<Settings, 'query' | 'reconnect'> & {
    query: Partial<QuerySettings>
    reconnect: Partial<ReconnectSettings>
  }
>

export const DEFAULT_QUERY_SETTINGS: QuerySettings = {
  defaultView: 'tree',
  pageSize: 50,
  defaultTimeoutMs: 60000,
  countInBackground: true,
  copyFormat: 'shell',
  historyLimit: DEFAULT_HISTORY_LIMIT
}

export const DEFAULT_RECONNECT_SETTINGS: ReconnectSettings = {
  restoreTabs: 'ask'
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system',
  accent: 'green',
  uiScale: 'default',
  query: DEFAULT_QUERY_SETTINGS,
  reconnect: DEFAULT_RECONNECT_SETTINGS
}

/** Runtime: the Electron desktop app or the web server (features/server-mode.md). */
export type AppMode = 'desktop' | 'server'

export interface AppInfo {
  mode: AppMode
  /** Signed-in user in server mode; always null in the desktop app. */
  user: CurrentUser | null
  version: string
  platform: string
  /** Locale reported by the OS, e.g. "it-IT". */
  systemLocale: string
}
