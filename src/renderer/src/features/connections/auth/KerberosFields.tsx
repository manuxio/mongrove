import { useTranslation } from 'react-i18next'
import {
  DEFAULT_KERBEROS_SERVICE,
  KERBEROS_CANONICALIZATIONS
} from '@shared/connections/auth-mechanisms'
import type { KerberosOptions } from '@shared/types/connection'
import { Select } from '@renderer/components/ui/Select'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsServerMode } from '@renderer/platform/mode'
import { SecretField } from '../SecretField'
import type { AuthFieldsProps } from './auth-props'

/** Kerberos (GSSAPI): principal, optional password and the service properties. */
export function KerberosFields({
  config,
  errors,
  secrets,
  stored,
  onSecretChange,
  setAuth
}: AuthFieldsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const { auth } = config
  const kerberos = auth.kerberos ?? {}
  const setKerberos = (patch: Partial<KerberosOptions>): void =>
    setAuth({ kerberos: { ...kerberos, ...patch } })
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <TextField
        label={t('auth.kerberos.principal')}
        value={auth.username ?? ''}
        onChange={(event) => setAuth({ username: event.target.value })}
        error={errors.username ? t(errors.username) : undefined}
        autoComplete="off"
        spellCheck={false}
        mono
      />
      <SecretField
        label={t('auth.kerberos.password')}
        hint={t(serverMode ? 'auth.kerberos.passwordHintServer' : 'auth.kerberos.passwordHint')}
        stored={stored.password}
        value={secrets.password}
        onChange={(value) => onSecretChange('password', value)}
      />
      <TextField
        label={t('auth.kerberos.serviceName')}
        hint={t('auth.kerberos.serviceNameHint', { default: DEFAULT_KERBEROS_SERVICE })}
        placeholder={DEFAULT_KERBEROS_SERVICE}
        value={kerberos.serviceName ?? ''}
        onChange={(event) => setKerberos({ serviceName: event.target.value })}
        spellCheck={false}
        mono
      />
      <TextField
        label={t('auth.kerberos.serviceRealm')}
        value={kerberos.serviceRealm ?? ''}
        onChange={(event) => setKerberos({ serviceRealm: event.target.value })}
        spellCheck={false}
        mono
      />
      <Select
        label={t('auth.kerberos.canonicalize')}
        value={kerberos.canonicalizeHostName ?? 'none'}
        onChange={(canonicalizeHostName) => setKerberos({ canonicalizeHostName })}
        options={KERBEROS_CANONICALIZATIONS.map((mode) => ({
          value: mode,
          label: t(`auth.kerberos.canonicalizeModes.${mode}`)
        }))}
      />
    </div>
  )
}
