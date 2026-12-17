import { useTranslation } from 'react-i18next'
import { DEFAULT_AUTH_SOURCE } from '@shared/connections/defaults'
import { TextField } from '@renderer/components/ui/TextField'
import { SecretField } from '../SecretField'
import type { AuthFieldsProps } from './auth-props'

/** DEFAULT, SCRAM and LDAP (PLAIN): user name and password; SCRAM also the auth database. */
export function PasswordFields({
  config,
  errors,
  secrets,
  stored,
  onSecretChange,
  setAuth
}: AuthFieldsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { auth } = config
  const ldap = auth.mechanism === 'PLAIN'
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <TextField
        label={t('auth.username')}
        value={auth.username ?? ''}
        onChange={(event) => setAuth({ username: event.target.value })}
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
      {ldap ? (
        <p className="text-fg-muted sm:col-span-2">{t('auth.externalSource')}</p>
      ) : (
        <TextField
          label={t('auth.authSource')}
          hint={t('auth.authSourceHint', { default: DEFAULT_AUTH_SOURCE })}
          placeholder={DEFAULT_AUTH_SOURCE}
          value={auth.authSource ?? ''}
          onChange={(event) => setAuth({ authSource: event.target.value })}
          spellCheck={false}
          mono
        />
      )}
    </div>
  )
}
