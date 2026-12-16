import { useTranslation } from 'react-i18next'
import type { Settings, SettingsPatch } from '@shared/types/settings'
import { SHELL_LOCKED_TIME_LIMITS_MS } from '@shared/types/shell'
import { RowSelect } from './RowSelect'
import { SettingRow, SettingsSection } from './SettingRow'

interface SectionProps {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

/** SmartShell: the time limit of read-only-locked shells (features/smartshell.md, rule 7). */
export function ShellSection({ settings, update }: SectionProps): React.JSX.Element {
  const { t } = useTranslation('settings')

  const limitLabel = (ms: number): string => {
    if (ms === 0) return t('shell.lockedTimeLimit.none')
    const seconds = ms / 1000
    return seconds <= 60
      ? t('shell.lockedTimeLimit.seconds', { count: seconds })
      : t('shell.lockedTimeLimit.minutes', { count: seconds / 60 })
  }

  return (
    <SettingsSection title={t('nav.shell')}>
      <SettingRow label={t('shell.lockedTimeLimit.label')} hint={t('shell.lockedTimeLimit.hint')}>
        {(a11y) => (
          <RowSelect
            value={String(settings.shell.lockedTimeLimitMs)}
            onChange={(value) => update({ shell: { lockedTimeLimitMs: Number(value) } })}
            options={SHELL_LOCKED_TIME_LIMITS_MS.map((ms) => ({
              value: String(ms),
              label: limitLabel(ms)
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
    </SettingsSection>
  )
}
