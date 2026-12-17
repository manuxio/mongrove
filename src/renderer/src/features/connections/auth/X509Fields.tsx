import { useTranslation } from 'react-i18next'
import type { TlsConfig } from '@shared/types/connection'
import { TextField } from '@renderer/components/ui/TextField'
import { FileField } from '../FileField'
import { SecretField } from '../SecretField'
import { AuthNote } from './AuthNote'
import type { AuthFieldsProps } from './auth-props'

/**
 * X.509: the client certificate and key are the TLS settings (same fields as the TLS tab);
 * choosing a certificate turns TLS on. The subject is optional.
 */
export function X509Fields({
  config,
  onChange,
  errors,
  secrets,
  stored,
  onSecretChange,
  setAuth
}: AuthFieldsProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { auth, tls } = config
  const setTls = (patch: Partial<TlsConfig>): void =>
    onChange((c) => ({ ...c, tls: { ...c.tls, ...patch, enabled: true } }))
  return (
    <div className="flex flex-col gap-4">
      <FileField
        label={t('tls.certificateFile')}
        kind="pem"
        value={tls.certificateFile}
        onChange={(certificateFile) => setTls({ certificateFile })}
        error={errors.x509Certificate ? t(errors.x509Certificate) : undefined}
      />
      <FileField
        label={t('tls.keyFile')}
        kind="pem"
        value={tls.keyFile}
        onChange={(keyFile) => setTls({ keyFile })}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SecretField
          label={t('tls.keyPassphrase')}
          stored={stored.tlsKeyPassphrase}
          value={secrets.tlsKeyPassphrase}
          onChange={(value) => onSecretChange('tlsKeyPassphrase', value)}
        />
        <TextField
          label={t('auth.x509.username')}
          hint={t('auth.x509.usernameHint')}
          value={auth.username ?? ''}
          onChange={(event) => setAuth({ username: event.target.value })}
          autoComplete="off"
          spellCheck={false}
          mono
        />
      </div>
      <AuthNote>{t('auth.x509.certificateHint')}</AuthNote>
    </div>
  )
}
