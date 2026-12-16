import { useTranslation } from 'react-i18next'
import {
  TAB_STYLES,
  UI_SCALES,
  type Settings,
  type SettingsPatch,
  type UiScale
} from '@shared/types/settings'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { AccentPicker } from './AccentPicker'
import { CodeFontSetting, DensitySetting } from './DisplaySettings'
import { LanguageSelector } from './LanguageSelector'
import { RowSelect } from './RowSelect'
import { SettingRow, SettingsSection } from './SettingRow'
import { useAppInfo } from './useAppInfo'

const UI_SCALE_PX: Record<UiScale, number> = { small: 12, default: 13, large: 14 }

interface SectionProps {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

/**
 * Language, theme, accent colour, density, interface text size, code font and selected-tab
 * style.
 */
export function AppearanceSection({ settings, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  const info = useAppInfo()

  return (
    <SettingsSection title={t('nav.appearance')}>
      <SettingRow label={t('language.label')} hint={t('language.hint')}>
        {(a11y) => (
          <LanguageSelector
            value={settings.language}
            onChange={(language) => update({ language })}
            systemLocale={info?.systemLocale}
            {...a11y}
          />
        )}
      </SettingRow>
      <SettingRow label={t('theme.label')}>
        {() => (
          <SegmentedControl
            ariaLabel={t('theme.label')}
            value={settings.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'system', label: t('theme.system') },
              { value: 'dark', label: t('theme.dark') },
              { value: 'light', label: t('theme.light') }
            ]}
          />
        )}
      </SettingRow>
      <SettingRow label={t('accent.label')} hint={t('accent.hint')}>
        {(a11y) => (
          <AccentPicker
            value={settings.accent}
            onChange={(accent) => update({ accent })}
            {...a11y}
          />
        )}
      </SettingRow>
      <DensitySetting settings={settings} update={update} />
      <SettingRow label={t('uiScale.label')}>
        {(a11y) => (
          <RowSelect
            value={settings.uiScale}
            onChange={(uiScale) => update({ uiScale })}
            options={UI_SCALES.map((scale) => ({
              value: scale,
              label: t(scale === 'default' ? 'uiScale.default' : 'uiScale.option', {
                size: UI_SCALE_PX[scale]
              })
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
      <CodeFontSetting settings={settings} update={update} />
      <SettingRow label={t('tabStyle.label')} hint={t(`tabStyle.hint.${settings.tabStyle}`)}>
        {(a11y) => (
          <RowSelect
            value={settings.tabStyle}
            onChange={(tabStyle) => update({ tabStyle })}
            options={TAB_STYLES.map((style) => ({
              value: style,
              label: t(`tabStyle.option.${style}`)
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
    </SettingsSection>
  )
}
