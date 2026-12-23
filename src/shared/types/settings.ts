import type { CurrentUser, ServerAuthMode } from './auth'
import type { CopyFormat } from './documents'
import { DEFAULT_HISTORY_LIMIT } from './history'
import { DEFAULT_SHELL_LOCKED_TIME_LIMIT_MS } from './shell'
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

/**
 * How the selected tab stands out in the tab strip (features/tab-styles.md):
 * - classic: every tab shows its connection colour on top; the selected one is white;
 * - raised: only the selected tab shows the colour, as a card joined to the page;
 * - underline: no colour bars; the selected tab has an accent underline;
 * - tint: only the selected tab shows the colour, as a tinted background and top bar;
 * - inverted: the selected tab is filled with the text colour.
 */
export const TAB_STYLES = ['classic', 'raised', 'underline', 'tint', 'inverted'] as const
export type TabStyle = (typeof TAB_STYLES)[number]

/**
 * Row density of trees, tables and lists (Settings › Appearance › Density): comfortable is
 * the original look, compact rows are a few pixels shorter (app/density.ts, styles.css).
 */
export const DENSITIES = ['compact', 'comfortable'] as const
export type Density = (typeof DENSITIES)[number]

/**
 * Monospaced font of code and data (Settings › Appearance › Code font). JetBrains Mono is
 * bundled; the others are used when installed (else JetBrains Mono); `system` is the
 * platform's default monospaced font. Font stacks live in the renderer (app/code-font.ts).
 */
export const CODE_FONTS = [
  'jetbrains-mono',
  'cascadia-mono',
  'consolas',
  'sf-mono',
  'menlo',
  'fira-code',
  'source-code-pro',
  'dejavu-sans-mono',
  'system'
] as const
export type CodeFont = (typeof CODE_FONTS)[number]

/** Code editor font size in px; 0 = the interface text size (13 px by default). */
export const CODE_FONT_SIZES = [0, 11, 12, 13, 14, 15, 16, 18] as const

export const RESULTS_VIEWS = ['tree', 'table'] as const
export type ResultsView = (typeof RESULTS_VIEWS)[number]

export const PAGE_SIZES = [10, 20, 50, 100, 200, 500, 1000] as const
export type PageSize = (typeof PAGE_SIZES)[number]

/** Query timeout choices in milliseconds; 0 means no timeout (no maxTimeMS sent). */
export const QUERY_TIMEOUTS_MS = [0, 5000, 15000, 30000, 60000, 120000, 300000] as const

/**
 * Data a page may load before the interface asks to download more, in MB
 * (features/progressive-results.md). Not under 16: the largest MongoDB document.
 */
export const DOWNLOAD_STEPS_MB = [16, 32, 64, 128, 256] as const
export const BYTES_PER_MB = 1024 * 1024

export interface QuerySettings {
  /** Results view of new query tabs. */
  defaultView: ResultsView
  /** Documents per page of new query tabs. */
  pageSize: PageSize
  /** Default `maxTimeMS` for queries; 0 = none. One of QUERY_TIMEOUTS_MS. */
  defaultTimeoutMs: number
  /** Data loaded before asking to download more, in MB. One of DOWNLOAD_STEPS_MB. */
  downloadStepMb: number
  /** Text format of copied documents (features/document-editing.md, "Copy"). */
  copyFormat: CopyFormat
  /** Query history entries kept (features/query-history.md). One of HISTORY_LIMITS. */
  historyLimit: number
  /**
   * Record in the query history the automatic run of a collection opened from the tree
   * (features/query-history.md). Off by default: it fills the history with `{}` queries.
   */
  recordOpenRun: boolean
}

export const RESTORE_TABS_MODES = ['ask', 'always', 'never'] as const
export type RestoreTabsMode = (typeof RESTORE_TABS_MODES)[number]

export interface ReconnectSettings {
  /** What to do with the remembered tabs of a connection when it reconnects. */
  restoreTabs: RestoreTabsMode
}

export interface ShellSettings {
  /**
   * Time limit of operations in read-only-locked shells (features/smartshell.md, rule 7),
   * in ms; 0 = none. One of SHELL_LOCKED_TIME_LIMITS_MS.
   */
  lockedTimeLimitMs: number
}

export interface UpdateSettings {
  /** Check GitHub Releases at most once a day (features/update-check.md). */
  checkAutomatically: boolean
  /** "Skip this version": no status bar notice for this version (semver, no "v"). */
  skippedVersion: string | null
  /** Epoch ms of the last check, for the once-a-day rule. */
  lastCheckAt: number | null
}

/** User settings persisted by main in userData/settings.json. */
export interface Settings {
  language: LanguageSetting
  theme: ThemeSetting
  accent: AccentId
  uiScale: UiScale
  /** Look of the selected tab. */
  tabStyle: TabStyle
  /** Row density of trees, tables and lists. */
  density: Density
  /** Monospaced font of code editors and data. */
  codeFont: CodeFont
  /** Code editor font size in px, 0 = interface text size. One of CODE_FONT_SIZES. */
  codeFontSize: number
  query: QuerySettings
  reconnect: ReconnectSettings
  shell: ShellSettings
  /** Update check of the desktop app (unused in server mode). */
  updates: UpdateSettings
}

/**
 * A settings patch: top-level fields replace the current value, nested groups (`query`,
 * `reconnect`, `shell`, `updates`) are merged field by field.
 */
export type SettingsPatch = Partial<
  Omit<Settings, 'query' | 'reconnect' | 'shell' | 'updates'> & {
    query: Partial<QuerySettings>
    reconnect: Partial<ReconnectSettings>
    shell: Partial<ShellSettings>
    updates: Partial<UpdateSettings>
  }
>

export const DEFAULT_QUERY_SETTINGS: QuerySettings = {
  defaultView: 'tree',
  pageSize: 50,
  defaultTimeoutMs: 60000,
  downloadStepMb: 16,
  copyFormat: 'shell',
  historyLimit: DEFAULT_HISTORY_LIMIT,
  recordOpenRun: false
}

export const DEFAULT_RECONNECT_SETTINGS: ReconnectSettings = {
  restoreTabs: 'ask'
}

export const DEFAULT_SHELL_SETTINGS: ShellSettings = {
  lockedTimeLimitMs: DEFAULT_SHELL_LOCKED_TIME_LIMIT_MS
}

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = {
  checkAutomatically: true,
  skippedVersion: null,
  lastCheckAt: null
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system',
  accent: 'green',
  uiScale: 'default',
  tabStyle: 'raised',
  density: 'comfortable',
  codeFont: 'jetbrains-mono',
  codeFontSize: 0,
  query: DEFAULT_QUERY_SETTINGS,
  reconnect: DEFAULT_RECONNECT_SETTINGS,
  shell: DEFAULT_SHELL_SETTINGS,
  updates: DEFAULT_UPDATE_SETTINGS
}

/** Runtime: the Electron desktop app or the web server (features/server-mode.md). */
export type AppMode = 'desktop' | 'server'

export interface AppInfo {
  mode: AppMode
  /** Signed-in user in server mode; always null in the desktop app. */
  user: CurrentUser | null
  /** Server mode: how users sign in (`MONGROVE_AUTH`). Absent in the desktop app. */
  authMode?: ServerAuthMode
  version: string
  platform: string
  /** Locale reported by the OS, e.g. "it-IT". */
  systemLocale: string
  /**
   * Runtime details for bug reports (Settings › About). Desktop: OS release, CPU
   * architecture and the Electron, Chrome and Node versions. Absent in server mode.
   */
  runtime?: AppRuntimeInfo
}

export interface AppRuntimeInfo {
  /** OS release, e.g. "10.0.26100". */
  osVersion: string
  /** CPU architecture, e.g. "x64", "arm64". */
  arch: string
  electron: string
  chrome: string
  node: string
}
