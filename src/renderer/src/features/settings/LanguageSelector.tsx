import { useTranslation } from 'react-i18next'
import { resolveLanguageSetting } from '@shared/i18n/resolve'
import { SUPPORTED_LANGUAGES } from '@shared/locales/languages'
import type { LanguageSetting } from '@shared/types/settings'
import { RowSelect, type RowSelectOption } from './RowSelect'
import type { RowA11y } from './SettingRow'

interface LanguageSelectorProps extends RowA11y {
  value: LanguageSetting
  onChange: (value: LanguageSetting) => void
  /** OS locale, to name the language "System" resolves to. */
  systemLocale: string | undefined
}

/** Settings > Language: "System (English)", then each language in its own language. */
export function LanguageSelector({
  value,
  onChange,
  systemLocale,
  ...a11y
}: LanguageSelectorProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const nameOf = (code: (typeof SUPPORTED_LANGUAGES)[number]): string =>
    t(`language.names.${code}`, { lng: code })
  const options: RowSelectOption<LanguageSetting>[] = [
    {
      value: 'system',
      label:
        systemLocale === undefined
          ? t('language.system')
          : t('language.systemWith', {
              language: nameOf(resolveLanguageSetting('system', systemLocale))
            })
    },
    ...SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: nameOf(code), lang: code }))
  ]
  return <RowSelect value={value} onChange={onChange} options={options} {...a11y} />
}
