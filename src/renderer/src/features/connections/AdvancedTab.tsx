import { useTranslation } from 'react-i18next'
import { READ_PREFERENCE_MODES } from '@shared/types/connection'
import { Select } from '@renderer/components/ui/Select'
import { TextField } from '@renderer/components/ui/TextField'
import { parsePort } from './port'
import type { ConnectionTabProps } from './tab-props'

export function AdvancedTab({ config, onChange, errors }: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  return (
    <div className="flex flex-col gap-4">
      <Select
        className="max-w-xs"
        label={t('advanced.readPreference')}
        value={config.readPreference}
        onChange={(readPreference) => onChange((c) => ({ ...c, readPreference }))}
        options={READ_PREFERENCE_MODES.map((mode) => ({
          value: mode,
          label: t(`readPreference.${mode}`)
        }))}
      />
      <TextField
        className="max-w-xs"
        label={t('advanced.maxTimeMS')}
        hint={t('advanced.maxTimeMSHint')}
        inputMode="numeric"
        value={
          config.maxTimeMS === undefined || Number.isNaN(config.maxTimeMS)
            ? ''
            : String(config.maxTimeMS)
        }
        onChange={(event) => {
          const text = event.target.value.trim()
          onChange((c) => ({ ...c, maxTimeMS: text === '' ? undefined : parsePort(text) }))
        }}
        error={errors.maxTimeMS ? t(errors.maxTimeMS) : undefined}
        mono
      />
    </div>
  )
}
