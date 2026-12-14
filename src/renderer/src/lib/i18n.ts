import type { i18n } from 'i18next'
import { useMemo } from 'react'
import { initReactI18next, useTranslation } from 'react-i18next'
import { createI18n } from '@shared/i18n/create-i18n'
import { createFormatters, type Formatters } from '@shared/i18n/format'
import { resolveLanguageSetting } from '@shared/i18n/resolve'
import { settingsBridge } from '@renderer/features/settings/settings-api'

let instance: i18n | undefined
let unsubscribe: (() => void) | undefined

/** The renderer i18n instance (available after `initRendererI18n()`). */
export function getRendererI18n(): i18n {
  if (!instance) throw new Error('initRendererI18n() must be called before rendering')
  return instance
}

/**
 * Reads the language setting and the OS locale from main, initialises react-i18next and
 * follows later settings changes immediately (no restart). Await it before rendering.
 */
export async function initRendererI18n(): Promise<void> {
  if (instance) return
  const api = settingsBridge()
  const [settings, info] = await Promise.all([api.settings.get(), api.app.getInfo()])
  const language = resolveLanguageSetting(settings.language, info.systemLocale)
  if (instance) return // a concurrent call finished first

  const i18n = createI18n(language, { modules: [initReactI18next] })
  instance = i18n
  document.documentElement.lang = language
  i18n.on('languageChanged', (lng) => {
    document.documentElement.lang = lng
  })

  unsubscribe?.()
  unsubscribe = api.settings.onChanged((next) => {
    const target = resolveLanguageSetting(next.language, info.systemLocale)
    if (target !== i18n.language) void i18n.changeLanguage(target)
  })
}

/** Intl helpers for the current interface language; re-created when it changes. */
export function useFormat(): Formatters {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  return useMemo(() => createFormatters(locale), [locale])
}
