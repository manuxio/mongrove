import { SUPPORTED_LANGUAGES } from '@shared/locales/languages'
import { COPY_FORMATS } from '@shared/types/documents'
import { HISTORY_LIMITS } from '@shared/types/history'
import { SHELL_LOCKED_TIME_LIMITS_MS } from '@shared/types/shell'
import {
  ACCENT_IDS,
  CODE_FONT_SIZES,
  CODE_FONTS,
  DEFAULT_SETTINGS,
  DENSITIES,
  DOWNLOAD_STEPS_MB,
  PAGE_SIZES,
  QUERY_TIMEOUTS_MS,
  RESTORE_TABS_MODES,
  RESULTS_VIEWS,
  TAB_STYLES,
  UI_SCALES,
  type AccentId,
  type LanguageSetting,
  type QuerySettings,
  type ReconnectSettings,
  type Settings,
  type SettingsPatch,
  type ShellSettings,
  type ThemeSetting,
  type UiScale,
  type UpdateSettings
} from '@shared/types/settings'
import { parseSemver } from '@shared/semver'

const LANGUAGES: readonly string[] = ['system', ...SUPPORTED_LANGUAGES]
const THEMES: readonly string[] = ['system', 'light', 'dark']

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function oneOf<T>(values: readonly T[]): (value: unknown) => value is T {
  return (value: unknown): value is T => (values as readonly unknown[]).includes(value)
}

export function isLanguageSetting(value: unknown): value is LanguageSetting {
  return typeof value === 'string' && LANGUAGES.includes(value)
}

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return typeof value === 'string' && THEMES.includes(value)
}

export const isAccentId: (value: unknown) => value is AccentId = oneOf(ACCENT_IDS)
export const isUiScale: (value: unknown) => value is UiScale = oneOf(UI_SCALES)

type Validators<T> = { [K in keyof T]: (value: unknown) => value is T[K] }

const queryValidators: Validators<QuerySettings> = {
  defaultView: oneOf(RESULTS_VIEWS),
  pageSize: oneOf(PAGE_SIZES),
  defaultTimeoutMs: (value): value is number =>
    (QUERY_TIMEOUTS_MS as readonly unknown[]).includes(value),
  downloadStepMb: (value): value is number =>
    (DOWNLOAD_STEPS_MB as readonly unknown[]).includes(value),
  copyFormat: oneOf(COPY_FORMATS),
  historyLimit: (value): value is number => (HISTORY_LIMITS as readonly unknown[]).includes(value),
  recordOpenRun: (value): value is boolean => typeof value === 'boolean'
}

const reconnectValidators: Validators<ReconnectSettings> = {
  restoreTabs: oneOf(RESTORE_TABS_MODES)
}

const shellValidators: Validators<ShellSettings> = {
  lockedTimeLimitMs: (value): value is number =>
    (SHELL_LOCKED_TIME_LIMITS_MS as readonly unknown[]).includes(value)
}

/** Longest version string accepted as `updates.skippedVersion`. */
const MAX_VERSION_LENGTH = 64

const updatesValidators: Validators<UpdateSettings> = {
  checkAutomatically: (value): value is boolean => typeof value === 'boolean',
  skippedVersion: (value): value is string | null =>
    value === null ||
    (typeof value === 'string' &&
      value.length <= MAX_VERSION_LENGTH &&
      parseSemver(value) !== null),
  lastCheckAt: (value): value is number | null =>
    value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
}

/** Per-field validators of the flat (non-nested) settings. */
const flatValidators: Validators<Omit<Settings, 'query' | 'reconnect' | 'shell' | 'updates'>> = {
  language: isLanguageSetting,
  theme: isThemeSetting,
  accent: isAccentId,
  uiScale: isUiScale,
  tabStyle: oneOf(TAB_STYLES),
  density: oneOf(DENSITIES),
  codeFont: oneOf(CODE_FONTS),
  codeFontSize: (value): value is number => (CODE_FONT_SIZES as readonly unknown[]).includes(value)
}

type FlatKey = keyof typeof flatValidators
const FLAT_KEYS = Object.keys(flatValidators) as FlatKey[]

/** Nested groups: merged field by field, each field validated on its own. */
const groups = {
  query: queryValidators,
  reconnect: reconnectValidators,
  shell: shellValidators,
  updates: updatesValidators
} as const
type GroupKey = keyof typeof groups
const GROUP_KEYS = Object.keys(groups) as GroupKey[]

/** Valid fields of an untrusted nested group (unknown keys and invalid values dropped). */
function pickValid<T extends object>(raw: unknown, validators: Validators<T>): Partial<T> {
  const out: Partial<T> = {}
  if (!isPlainObject(raw)) return out
  for (const key of Object.keys(validators) as (keyof T & string)[]) {
    if (!Object.hasOwn(raw, key)) continue
    const value = raw[key]
    if (validators[key](value)) out[key] = value
  }
  return out
}

/**
 * Builds valid `Settings` from untrusted data (e.g. the file on disk): every missing or
 * invalid field — nested ones included — falls back to its `DEFAULT_SETTINGS` value;
 * unknown keys are dropped. Files written by older versions (without the newer fields)
 * load with defaults for what is missing.
 */
export function sanitizeSettings(raw: unknown): Settings {
  const source = isPlainObject(raw) ? raw : {}
  const result: Settings = {
    ...DEFAULT_SETTINGS,
    query: { ...DEFAULT_SETTINGS.query, ...pickValid(source['query'], queryValidators) },
    reconnect: {
      ...DEFAULT_SETTINGS.reconnect,
      ...pickValid(source['reconnect'], reconnectValidators)
    },
    shell: { ...DEFAULT_SETTINGS.shell, ...pickValid(source['shell'], shellValidators) },
    updates: { ...DEFAULT_SETTINGS.updates, ...pickValid(source['updates'], updatesValidators) }
  }
  for (const key of FLAT_KEYS) {
    if (!Object.hasOwn(source, key)) continue
    const value = source[key]
    if (flatValidators[key](value)) assign(result, key, value)
  }
  return result
}

/**
 * Keeps only the valid fields of an untrusted patch. Unknown keys and invalid values are
 * ignored (the current value is kept); nested groups keep their valid fields only and are
 * omitted when none is left. Returns `null` if `raw` is not a plain object.
 */
export function sanitizeSettingsPatch(raw: unknown): SettingsPatch | null {
  if (!isPlainObject(raw)) return null
  const patch: SettingsPatch = {}
  for (const key of FLAT_KEYS) {
    if (!Object.hasOwn(raw, key)) continue
    const value = raw[key]
    if (flatValidators[key](value)) assign(patch, key, value)
  }
  if (Object.hasOwn(raw, 'query')) {
    const query = pickValid(raw['query'], queryValidators)
    if (Object.keys(query).length > 0) patch.query = query
  }
  if (Object.hasOwn(raw, 'reconnect')) {
    const reconnect = pickValid(raw['reconnect'], reconnectValidators)
    if (Object.keys(reconnect).length > 0) patch.reconnect = reconnect
  }
  if (Object.hasOwn(raw, 'shell')) {
    const shell = pickValid(raw['shell'], shellValidators)
    if (Object.keys(shell).length > 0) patch.shell = shell
  }
  if (Object.hasOwn(raw, 'updates')) {
    const updates = pickValid(raw['updates'], updatesValidators)
    if (Object.keys(updates).length > 0) patch.updates = updates
  }
  return patch
}

/** Applies a (valid) patch: flat fields replace, nested groups merge. */
export function mergeSettings(current: Settings, patch: SettingsPatch): Settings {
  return sanitizeSettings({
    ...current,
    ...patch,
    query: { ...current.query, ...patch.query },
    reconnect: { ...current.reconnect, ...patch.reconnect },
    shell: { ...current.shell, ...patch.shell },
    updates: { ...current.updates, ...patch.updates }
  })
}

export function settingsEqual(a: Settings, b: Settings): boolean {
  return (
    FLAT_KEYS.every((key) => a[key] === b[key]) &&
    GROUP_KEYS.every((group) => {
      const left = a[group] as unknown as Record<string, unknown>
      const right = b[group] as unknown as Record<string, unknown>
      return Object.keys(groups[group]).every((key) => left[key] === right[key])
    })
  )
}

/** Deep copy (settings only hold primitives and one level of nested groups). */
export function cloneSettings(settings: Settings): Settings {
  return {
    ...settings,
    query: { ...settings.query },
    reconnect: { ...settings.reconnect },
    shell: { ...settings.shell },
    updates: { ...settings.updates }
  }
}

function assign<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
  target[key] = value
}
