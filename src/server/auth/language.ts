import type { i18n } from 'i18next'
import { createI18n } from '@shared/i18n/create-i18n'
import {
  FALLBACK_LANGUAGE,
  SUPPORTED_LANGUAGES,
  resolveLanguage,
  type LanguageCode
} from '@shared/locales/languages'

/**
 * The best supported language for an `Accept-Language` header (q-values honoured), English
 * when nothing matches.
 */
export function languageFromAcceptLanguage(header: string | undefined): LanguageCode {
  if (!header) return FALLBACK_LANGUAGE
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';')
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
      const quality = q === undefined ? 1 : Number(q.slice(2))
      return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index }
    })
    .filter((entry) => entry.tag !== '' && entry.tag !== '*' && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
  for (const { tag } of ranked) {
    const base = tag.toLowerCase().split(/[-_]/)[0] ?? ''
    if ((SUPPORTED_LANGUAGES as readonly string[]).includes(base)) return resolveLanguage(tag)
  }
  return FALLBACK_LANGUAGE
}

/** The first locale tag of an `Accept-Language` header (reported as `AppInfo.systemLocale`). */
export function localeFromAcceptLanguage(header: string | undefined): string {
  const first = header?.split(',')[0]?.split(';')[0]?.trim()
  return first && /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/.test(first) ? first : FALLBACK_LANGUAGE
}

const instances = new Map<LanguageCode, i18n>()

/** A shared i18next instance per language for the server's own pages. */
export function serverI18n(language: LanguageCode): i18n {
  let instance = instances.get(language)
  if (!instance) {
    instance = createI18n(language)
    instances.set(language, instance)
  }
  return instance
}
