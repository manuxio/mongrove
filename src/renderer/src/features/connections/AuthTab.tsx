import { useTranslation } from 'react-i18next'
import { AUTH_MECHANISMS } from '@shared/connections/auth-mechanisms'
import type { AuthConfig } from '@shared/types/connection'
import { Select } from '@renderer/components/ui/Select'
import { useIsServerMode } from '@renderer/platform/mode'
import { AwsFields } from './auth/AwsFields'
import { KerberosFields } from './auth/KerberosFields'
import { OidcFields } from './auth/OidcFields'
import { PasswordFields } from './auth/PasswordFields'
import { X509Fields } from './auth/X509Fields'
import type { AuthFieldsProps } from './auth/auth-props'
import { withMechanism } from './auth/mechanism-change'
import type { ConnectionTabProps } from './tab-props'

function MechanismFields(props: AuthFieldsProps): React.JSX.Element | null {
  switch (props.config.auth.mechanism) {
    case 'none':
      return null
    case 'MONGODB-X509':
      return <X509Fields {...props} />
    case 'GSSAPI':
      return <KerberosFields {...props} />
    case 'MONGODB-AWS':
      return <AwsFields {...props} />
    case 'MONGODB-OIDC':
      return <OidcFields {...props} />
    default:
      return <PasswordFields {...props} />
  }
}

/** Authentication tab (features/auth-mechanisms.md): the mechanism and its fields. */
export function AuthTab(props: ConnectionTabProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const serverMode = useIsServerMode()
  const { config, onChange } = props
  const setAuth = (patch: Partial<AuthConfig>): void =>
    onChange((c) => ({ ...c, auth: { ...c.auth, ...patch } }))
  return (
    <div className="flex flex-col gap-4">
      <Select
        className="max-w-xs"
        label={t('auth.mechanism')}
        value={config.auth.mechanism}
        onChange={(mechanism) => onChange((c) => withMechanism(c, mechanism, serverMode))}
        options={AUTH_MECHANISMS.map((m) => ({ value: m, label: t(`auth.mechanisms.${m}`) }))}
      />
      <MechanismFields {...props} setAuth={setAuth} />
    </div>
  )
}
