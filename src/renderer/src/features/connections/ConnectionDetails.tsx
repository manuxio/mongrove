import { useTranslation } from 'react-i18next'
import { formatHostList } from '@shared/connections/hosts'
import { connectionLabelParts } from '@shared/connections/label'
import type { ConnectionConfig, SavedConnection } from '@shared/types/connection'
import { useFormat } from '@renderer/lib/i18n'
import { AccessBadge } from '../access/AccessBadge'
import { useAccessContext } from '../access/hooks'
import { accessBadgeLevel } from '../access/permissions'
import { EnvironmentBadge } from './EnvironmentBadge'

function useAddressRow(config: ConnectionConfig): { label: string; value: string } {
  const { t } = useTranslation('connections')
  if (config.kind === 'replicaSet') {
    return { label: t('details.members'), value: formatHostList(config.hosts) }
  }
  if (config.kind === 'uri') return { label: t('details.uri'), value: config.uri ?? '' }
  return { label: t('details.host'), value: connectionLabelParts(config).address }
}

/** "Mechanism · user · detail" for the details row (features/auth-mechanisms.md). */
function useAuthSummary(config: ConnectionConfig): string {
  const { t } = useTranslation('connections')
  const { auth } = config
  if (auth.mechanism === 'none') return t('details.noAuth')
  const mechanism = t(`auth.mechanisms.${auth.mechanism}`)
  let detail: string | undefined
  if (auth.mechanism === 'MONGODB-AWS') {
    detail =
      auth.aws?.source === 'accessKey'
        ? t('details.awsSources.accessKey', { key: auth.username ?? '' })
        : t('details.awsSources.environment')
  } else if (auth.mechanism === 'MONGODB-OIDC') {
    detail =
      auth.oidc?.flow === 'machine'
        ? t('details.oidcEnvironment', {
            environment: t(`auth.oidc.environments.${auth.oidc.environment ?? 'azure'}`)
          })
        : t('details.oidcBrowser')
  }
  // The AWS access key id is in the detail, not shown as a user.
  const withUser =
    auth.username && auth.mechanism !== 'MONGODB-AWS'
      ? t('details.authWithUser', { mechanism, user: auth.username })
      : mechanism
  return detail ? t('details.joined', { a: withUser, b: detail }) : withUser
}

/** Read-only summary of a connection (top of the manager's detail pane). */
export function ConnectionDetails({
  connection
}: {
  connection: SavedConnection
}): React.JSX.Element {
  const { t } = useTranslation('connections')
  const { formatDateTime } = useFormat()
  const { config } = connection
  const address = useAddressRow(config)
  const accessLevel = accessBadgeLevel(useAccessContext(), connection)

  const auth = useAuthSummary(config)
  const tls = config.tls.enabled ? t('details.tlsOn') : t('details.tlsOff')
  const ssh = config.ssh.enabled
    ? t('details.sshVia', { host: config.ssh.host })
    : t('details.noSsh')

  const rows: { label: string; value: string; mono?: boolean }[] = [
    { ...address, mono: true },
    ...(config.replicaSetName
      ? [{ label: t('details.replicaSet'), value: config.replicaSetName, mono: true }]
      : []),
    { label: t('details.readPreference'), value: t(`readPreference.${config.readPreference}`) },
    { label: t('details.authentication'), value: auth },
    { label: t('details.tlsSsh'), value: t('details.joined', { a: tls, b: ssh }) },
    ...(config.group ? [{ label: t('details.group'), value: config.group }] : []),
    {
      label: t('details.lastConnected'),
      value: config.lastConnectedAt
        ? formatDateTime(new Date(config.lastConnectedAt))
        : t('details.never')
    }
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <EnvironmentBadge environment={config.appearance.environment} />
        <h3 className="min-w-0 text-base font-semibold break-words">{config.name}</h3>
        <AccessBadge level={accessLevel} />
      </div>
      <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-6 gap-y-1.5">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-fg-muted">{row.label}</dt>
            <dd className={`min-w-0 break-all select-text ${row.mono ? 'font-mono' : ''}`}>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
