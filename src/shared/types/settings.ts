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
}

export const RESTORE_TABS_MODES = ['ask', 'always', 'never'] as const
export type RestoreTabsMode = (typeof RESTORE_TABS_MODES)[number]

export interface ReconnectSettings {
  /** What to do with the remembered tabs of a connection when it reconnects. */
  restoreTabs: RestoreTabsMode
}

/**
 * How the colour of the active tab's connection shows in the workspace (§13), for
 * connections with "show this colour in the workspace" on:
 * - `none`: not shown;
 * - `line`: a line along the bottom of the top bar;
 * - `border`: a frame around the main area (tab strip and tab content);
 * - `tint`: the chrome (top bar, sidebar, tab strip, status bar) mixed with the colour.
 */
export const WORKSPACE_COLOR_STYLES = ['none', 'line', 'border', 'tint'] as const
export type WorkspaceColorStyle = (typeof WORKSPACE_COLOR_STYLES)[number]

/** Tint strength range in percent (whole numbers; the slider moves in steps of 2). */
export const WORKSPACE_TINT_MIN = 0
export const WORKSPACE_TINT_MAX = 40
export const WORKSPACE_TINT_STEP = 2

export interface WorkspaceColorSettings {
  style: WorkspaceColorStyle
  /**
   * Tint only: percentage of the connection colour mixed into the chrome, 0–40. Lowered per
   * colour and theme when chrome text would drop below 4.5:1 contrast.
   */
  strength: number
}

/** User settings persisted by main in userData/settings.json. */
export interface Settings {
  language: LanguageSetting
  theme: ThemeSetting
  accent: AccentId
  uiScale: UiScale
  query: QuerySettings
  reconnect: ReconnectSettings
  workspaceColor: WorkspaceColorSettings
}

/**
 * A settings patch: top-level fields replace the current value, nested groups (`query`,
 * `reconnect`, `workspaceColor`) are merged field by field.
 */
export type SettingsPatch = Partial<
  Omit<Settings, 'query' | 'reconnect' | 'workspaceColor'> & {
    query: Partial<QuerySettings>
    reconnect: Partial<ReconnectSettings>
    workspaceColor: Partial<WorkspaceColorSettings>
  }
>

export const DEFAULT_QUERY_SETTINGS: QuerySettings = {
  defaultView: 'tree',
  pageSize: 50,
  defaultTimeoutMs: 60000,
  countInBackground: true
}

export const DEFAULT_RECONNECT_SETTINGS: ReconnectSettings = {
  restoreTabs: 'ask'
}

export const DEFAULT_WORKSPACE_COLOR_SETTINGS: WorkspaceColorSettings = {
  style: 'line',
  strength: 12
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system',
  accent: 'green',
  uiScale: 'default',
  query: DEFAULT_QUERY_SETTINGS,
  reconnect: DEFAULT_RECONNECT_SETTINGS,
  workspaceColor: DEFAULT_WORKSPACE_COLOR_SETTINGS
}

export interface AppInfo {
  version: string
  platform: string
  /** Locale reported by the OS, e.g. "it-IT". */
  systemLocale: string
}
