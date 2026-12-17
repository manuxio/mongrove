import { useTranslation } from 'react-i18next'
import { HISTORY_LIMITS } from '@shared/types/history'
import type { Settings, SettingsPatch } from '@shared/types/settings'
import { Switch } from '@renderer/components/ui/Switch'
import { RowSelect } from '../settings/RowSelect'
import { SettingRow } from '../settings/SettingRow'

/**
 * Settings › Queries › Query history: how many entries are kept, and whether the automatic
 * run of a collection opened from the tree is recorded.
 */
export function HistoryLimitSetting({
  settings,
  update
}: {
  settings: Settings
  update: (patch: SettingsPatch) => void
}): React.JSX.Element {
  const { t } = useTranslation('history')
  return (
    <>
      <SettingRow label={t('settings.limit.label')} hint={t('settings.limit.hint')}>
        {(a11y) => (
          <RowSelect
            value={String(settings.query.historyLimit)}
            onChange={(value) => {
              const historyLimit = HISTORY_LIMITS.find((limit) => String(limit) === value)
              if (historyLimit) update({ query: { historyLimit } })
            }}
            options={HISTORY_LIMITS.map((limit) => ({
              value: String(limit),
              label: t('settings.limit.option', { count: limit })
            }))}
            {...a11y}
          />
        )}
      </SettingRow>
      <div className="py-2">
        <Switch
          checked={settings.query.recordOpenRun}
          onCheckedChange={(recordOpenRun) => update({ query: { recordOpenRun } })}
          label={t('settings.recordOpenRun.label')}
          description={t('settings.recordOpenRun.hint')}
        />
      </div>
    </>
  )
}
