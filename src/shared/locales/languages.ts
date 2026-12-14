/** Languages Mongrove ships with. English is the base language and the fallback. */
export const SUPPORTED_LANGUAGES = ['en', 'it'] as const
export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]
export const FALLBACK_LANGUAGE: LanguageCode = 'en'

/** Resolves a system locale such as "it-IT" to a supported language. */
export function resolveLanguage(locale: string | undefined): LanguageCode {
  const base = (locale ?? '').toLowerCase().split(/[-_]/)[0]
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(base ?? '')
    ? (base as LanguageCode)
    : FALLBACK_LANGUAGE
}
