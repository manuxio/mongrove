import i18next, { type i18n, type Module, type ThirdPartyModule } from 'i18next'
import ICU from 'i18next-icu'
import { DEFAULT_NAMESPACE, FALLBACK_LANGUAGE, NAMESPACES, resources } from '../locales'
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../locales/languages'

export interface CreateI18nOptions {
  /** Extra i18next modules, e.g. `initReactI18next` in the renderer. */
  modules?: readonly (Module | ThirdPartyModule)[]
}

/**
 * Creates an isolated i18next instance that uses ICU message format, bundles every
 * translation file and falls back to English. Resources are inline, so the instance is
 * ready as soon as this function returns.
 */
export function createI18n(language: LanguageCode, options: CreateI18nOptions = {}): i18n {
  const instance = i18next.createInstance()
  instance.use(new ICU())
  for (const module of options.modules ?? []) instance.use(module)
  void instance.init({
    lng: language,
    fallbackLng: FALLBACK_LANGUAGE,
    supportedLngs: [...SUPPORTED_LANGUAGES],
    resources,
    ns: [...NAMESPACES],
    defaultNS: DEFAULT_NAMESPACE,
    initAsync: false,
    returnNull: false,
    interpolation: { escapeValue: false }
  })
  return instance
}
