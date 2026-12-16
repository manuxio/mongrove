import { useTranslation } from 'react-i18next'
import type { ServerStatusSnapshot } from '@shared/types/server-status'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'
import { overallHealth, uptimeParts, type Health } from './metrics'

const HEALTH_TONES: Record<Health, BadgeTone> = {
  healthy: 'success',
  warning: 'warning',
  critical: 'danger'
}

/**
 * `Orders Prod [Healthy] MongoDB 8.0.4 · replica set rs0 · WiredTiger · up 41 d 6 h · host`
 * (mockup 06).
 */
export function StatusHeader({
  name,
  snapshot
}: {
  name: string
  snapshot: ServerStatusSnapshot
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const health = overallHealth(snapshot)
  const deployment =
    snapshot.topology === 'replicaSet'
      ? t('header.replicaSet', { name: snapshot.setName ?? '' })
      : t(`header.topology.${snapshot.topology}`)
  const parts = [
    t('header.version', { version: snapshot.version }),
    deployment,
    snapshot.storageEngine,
    t('header.uptime', uptimeParts(snapshot.uptimeSeconds)),
    snapshot.host
  ].filter((part): part is string => typeof part === 'string' && part !== '')
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-title font-semibold break-all text-fg">{name}</h2>
      <Badge tone={HEALTH_TONES[health]}>{t(`health.${health}`)}</Badge>
      <p className="min-w-0 break-words text-fg-muted">{parts.join(' · ')}</p>
    </div>
  )
}
