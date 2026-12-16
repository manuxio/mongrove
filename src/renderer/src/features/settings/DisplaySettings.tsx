import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@renderer/components/ui/Select'
import {
  CODE_FONT_SIZES,
  CODE_FONTS,
  type Settings,
  type SettingsPatch
} from '@shared/types/settings'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { RowSelect } from './RowSelect'
import { SettingRow } from './SettingRow'

interface Props {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

/** Settings › Appearance › Density (mockup 13). */
export function DensitySetting({ settings, update }: Props): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <SettingRow label={t('density.label')} hint={t('density.hint')}>
      {() => (
        <SegmentedControl
          ariaLabel={t('density.label')}
          value={settings.density}
          onChange={(density) => update({ density })}
          options={[
            { value: 'compact', label: t('density.compact') },
            { value: 'comfortable', label: t('density.comfortable') }
          ]}
        />
      )}
    </SettingRow>
  )
}

/** Settings › Appearance › Code font: the font and the code editor font size (mockup 13). */
export function CodeFontSetting({ settings, update }: Props): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <SettingRow label={t('codeFont.label')} hint={t('codeFont.hint')}>
      {(a11y) => (
        <div className="flex max-w-[22rem] flex-wrap gap-2 sm:flex-nowrap">
          <div className="min-w-0 flex-1">
            <RowSelect
              value={settings.codeFont}
              onChange={(value) => {
                const codeFont = CODE_FONTS.find((font) => font === value)
                if (codeFont) update({ codeFont })
              }}
              options={CODE_FONTS.map((font) => ({
                value: font,
                label: t(`codeFont.option.${font}`)
              }))}
              {...a11y}
            />
          </div>
          <NativeSelect
            ariaLabel={t('codeFont.size.label')}
            value={String(settings.codeFontSize)}
            onChange={(value) => {
              const codeFontSize = CODE_FONT_SIZES.find((size) => String(size) === value)
              if (codeFontSize !== undefined) update({ codeFontSize })
            }}
            options={CODE_FONT_SIZES.map((size) => ({
              value: String(size),
              label: size === 0 ? t('codeFont.size.auto') : t('codeFont.size.option', { size })
            }))}
            className="w-28 shrink-0"
          />
        </div>
      )}
    </SettingRow>
  )
}
