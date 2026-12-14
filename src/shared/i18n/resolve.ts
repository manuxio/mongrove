import { resolveLanguage, type LanguageCode } from '../locales/languages'
import type { LanguageSetting } from '../types/settings'

/** Turns the language setting into a concrete language, using the OS locale for "system". */
export function resolveLanguageSetting(
  setting: LanguageSetting,
  systemLocale: string | undefined
): LanguageCode {
  return setting === 'system' ? resolveLanguage(systemLocale) : setting
}
