import { useTranslation } from 'react-i18next'
import { DEFAULT_AUTH_SOURCE } from '@shared/connections/defaults'
import type { AuthMechanism } from '@shared/types/connection'
import { Select } from '@renderer/components/ui/Select'
import { TextField } from '@renderer/components/ui/TextField'
import { SecretField } from './SecretField'
import type { ConnectionTabProps } from './tab-props'

const MECHANISMS: readonly AuthMechanism[] = ['none', 'DEFAULT', 'SCRAM-SHA-256', 'SCRAM-SHA-1']

export function AuthTab({
  config,
  onChange,
  errors,
  secrets,
  stored,
  onSecretChange
}: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { auth } = config
  return (
    <div className="flex flex-col gap-4">
      <Select
        className="max-w-xs"
        label={t('auth.mechanism')}
        value={auth.mechanism}
        onChange={(mechanism) => onChange((c) => ({ ...c, auth: { ...c.auth, mechanism } }))}
        options={MECHANISMS.map((m) => ({ value: m, label: t(`auth.mechanisms.${m}`) }))}
      />
      {auth.mechanism !== 'none' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label={t('auth.username')}
            value={auth.username ?? ''}
            onChange={(event) =>
              onChange((c) => ({ ...c, auth: { ...c.auth, username: event.target.value } }))
            }
            error={errors.username ? t(errors.username) : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <SecretField
            label={t('auth.password')}
            stored={stored.password}
            value={secrets.password}
            onChange={(value) => onSecretChange('password', value)}
          />
          <TextField
            label={t('auth.authSource')}
            hint={t('auth.authSourceHint', { default: DEFAULT_AUTH_SOURCE })}
            placeholder={DEFAULT_AUTH_SOURCE}
            value={auth.authSource ?? ''}
            onChange={(event) =>
              onChange((c) => ({ ...c, auth: { ...c.auth, authSource: event.target.value } }))
            }
            spellCheck={false}
            mono
          />
        </div>
      )}
    </div>
  )
}
