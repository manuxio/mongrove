import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { WifiOffIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { useConnectionsStore, useSavedConnection } from '../connections/store'
import { connectionHealth, useReconnect } from './ConnectionLostState'
import { formatElapsed } from './elapsed'
import { useNow } from './use-now'

/**
 * A line above a tab's content while its connection is lost or failed
 * (features/error-states.md): the tab keeps its content, the user can reconnect from here.
 * Nothing is shown while the connection is fine.
 */
export function ConnectionLostBanner({
  connectionId
}: {
  connectionId: string
}): React.JSX.Element | null {
  const status = useConnectionsStore((s) => s.statuses[connectionId])
  // A connection the store never saw open (e.g. a restored tab not connected yet) or one
  // closed on purpose has no banner: only lost and failed ones do.
  if (!status || status.state === 'disconnected' || status.state === 'connecting') return null
  const health = connectionHealth(status)
  if (health.kind === 'ok') return null
  return <Banner connectionId={connectionId} since={health.kind === 'lost' ? health.since : null} />
}

function Banner({
  connectionId,
  since
}: {
  connectionId: string
  since: number | null
}): React.JSX.Element {
  const { t } = useTranslation('states')
  const { locale } = useFormat()
  const connection = useSavedConnection(connectionId)
  const now = useNow(1000)
  const { busy, reconnect } = useReconnect(connectionId)
  const name = connection?.config.name ?? t('connectionLost.unknownConnection')
  return (
    <div
      role="status"
      className="mx-4 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-warning/40 bg-warning/10 px-3 py-1.5"
    >
      <WifiOffIcon className="size-4 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 text-fg">
        {since !== null
          ? t('connectionLost.bannerLostFor', { name, elapsed: formatElapsed(locale, now - since) })
          : t('connectionLost.bannerClosed', { name })}
      </span>
      <Button size="sm" disabled={busy} onClick={reconnect}>
        {busy ? t('connectionLost.reconnecting') : t('connectionLost.reconnect')}
      </Button>
    </div>
  )
}
