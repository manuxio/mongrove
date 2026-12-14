import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { SUPPORTED_LANGUAGES } from '@shared/locales/languages'
import type { LanguageSetting } from '@shared/types/settings'
import { useLanguageSetting } from './useLanguageSetting'

const OPTIONS: readonly LanguageSetting[] = ['system', ...SUPPORTED_LANGUAGES]

function isLanguageSetting(value: string): value is LanguageSetting {
  return (OPTIONS as readonly string[]).includes(value)
}

/** Settings > Language. The change applies immediately, without restart. */
export function LanguageSelector(): React.JSX.Element {
  const { t } = useTranslation('settings')
  const id = useId()
  const descriptionId = `${id}-description`
  const [language, setLanguage] = useLanguageSetting()

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-neutral-800 dark:text-neutral-100">
        {t('language.label')}
      </label>
      <select
        id={id}
        aria-describedby={descriptionId}
        value={language ?? 'system'}
        disabled={language === undefined}
        onChange={(event) => {
          if (isLanguageSetting(event.target.value)) setLanguage(event.target.value)
        }}
        className="w-fit min-w-48 rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-60 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
      >
        <option value="system">{t('language.system')}</option>
        {SUPPORTED_LANGUAGES.map((code) => (
          // Each language is named in its own language, whatever the current one is.
          <option key={code} value={code} lang={code}>
            {t(`language.names.${code}`, { lng: code })}
          </option>
        ))}
      </select>
      <p id={descriptionId} className="text-xs text-neutral-600 dark:text-neutral-400">
        {t('language.description')}
      </p>
    </div>
  )
}
