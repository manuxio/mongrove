import { useTranslation } from 'react-i18next'
import type { Settings, SettingsPatch } from '@shared/types/settings'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { SettingRow, SettingsSection } from './SettingRow'

interface SectionProps {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

/** What happens to the remembered tabs of a connection when it reconnects. */
export function ConnectionsSection({ settings, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <SettingsSection title={t('nav.connections')}>
      <SettingRow label={t('reconnect.restoreTabs.label')} hint={t('reconnect.restoreTabs.hint')}>
        {() => (
          <SegmentedControl
            ariaLabel={t('reconnect.restoreTabs.label')}
            value={settings.reconnect.restoreTabs}
            onChange={(restoreTabs) => update({ reconnect: { restoreTabs } })}
            options={[
              { value: 'ask', label: t('reconnect.restoreTabs.ask') },
              { value: 'always', label: t('reconnect.restoreTabs.always') },
              { value: 'never', label: t('reconnect.restoreTabs.never') }
            ]}
          />
        )}
      </SettingRow>
    </SettingsSection>
  )
}
