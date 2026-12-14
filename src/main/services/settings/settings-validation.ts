import { SUPPORTED_LANGUAGES } from '@shared/locales/languages'
import {
  DEFAULT_SETTINGS,
  type LanguageSetting,
  type Settings,
  type ThemeSetting
} from '@shared/types/settings'

const LANGUAGES: readonly string[] = ['system', ...SUPPORTED_LANGUAGES]
const THEMES: readonly string[] = ['system', 'light', 'dark']

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

export function isLanguageSetting(value: unknown): value is LanguageSetting {
  return typeof value === 'string' && LANGUAGES.includes(value)
}

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return typeof value === 'string' && THEMES.includes(value)
}

/** Per-field validators; one entry per key of `Settings`. */
const validators: { [K in keyof Settings]: (value: unknown) => value is Settings[K] } = {
  language: isLanguageSetting,
  theme: isThemeSetting
}

const SETTING_KEYS = Object.keys(validators) as (keyof Settings)[]

/**
 * Builds valid `Settings` from untrusted data (e.g. the file on disk): every missing or
 * invalid field falls back to its `DEFAULT_SETTINGS` value; unknown keys are dropped.
 */
export function sanitizeSettings(raw: unknown): Settings {
  const source = isPlainObject(raw) ? raw : {}
  const result: Settings = { ...DEFAULT_SETTINGS }
  for (const key of SETTING_KEYS) {
    const value = source[key]
    if (validators[key](value)) assign(result, key, value)
  }
  return result
}

/**
 * Keeps only the valid fields of an untrusted patch. Unknown keys and invalid values are
 * ignored (the current value is kept). Returns `null` if `raw` is not a plain object.
 */
export function sanitizeSettingsPatch(raw: unknown): Partial<Settings> | null {
  if (!isPlainObject(raw)) return null
  const patch: Partial<Settings> = {}
  for (const key of SETTING_KEYS) {
    if (!Object.hasOwn(raw, key)) continue
    const value = raw[key]
    if (validators[key](value)) assign(patch, key, value)
  }
  return patch
}

export function settingsEqual(a: Settings, b: Settings): boolean {
  return SETTING_KEYS.every((key) => a[key] === b[key])
}

function assign<K extends keyof Settings>(
  target: Partial<Settings>,
  key: K,
  value: Settings[K]
): void {
  target[key] = value
}
