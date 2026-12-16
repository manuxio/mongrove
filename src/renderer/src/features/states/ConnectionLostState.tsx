import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectionStatus } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { WifiOffIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { useConnectionsStore, useSavedConnection } from '../connections/store'
import { formatElapsed } from './elapsed'
import { useNow } from './use-now'

export type ConnectionHealth =
  { kind: 'ok' } | { kind: 'lost'; since: number } | { kind: 'closed'; message: string | null }

/** How a connection is doing, for the connection-lost states. */
export function connectionHealth(status: ConnectionStatus | undefined): ConnectionHealth {
  // 'connecting': being opened again (Reconnect now on a failed connection).
  if (!status || status.state !== 'connected') {
    return { kind: 'closed', message: status?.error?.message ?? null }
  }
  if (status.lostSince !== undefined) {
    const since = Date.parse(status.lostSince)
    return { kind: 'lost', since: Number.isNaN(since) ? Date.now() : since }
  }
  return { kind: 'ok' }
}

/** "Reconnect now", with its busy state. */
export function useReconnect(connectionId: string): { busy: boolean; reconnect: () => void } {
  const [busy, setBusy] = useState(false)
  const connecting = useConnectionsStore((s) => s.statuses[connectionId]?.state === 'connecting')
  return {
    busy: busy || connecting,
    reconnect: () => {
      setBusy(true)
      void useConnectionsStore
        .getState()
        .reconnect(connectionId)
        .finally(() => setBusy(false))
    }
  }
}

interface ConnectionLostStateProps {
  connectionId: string
  /** The driver message of the failed operation, shown under Details. */
  message?: string
  /** Runs the failed operation again (shown once the connection answers again). */
  onRetry?: () => void
}

/**
 * "Connection lost" (mockup 14, features/error-states.md): an operation failed because the
 * server stopped answering. Says since when, that tabs are kept, and offers Reconnect now and
 * the details of the error.
 */
export function ConnectionLostState({
  connectionId,
  message,
  onRetry
}: ConnectionLostStateProps): React.JSX.Element {
  const { t } = useTranslation('states')
  const { locale } = useFormat()
  const connection = useSavedConnection(connectionId)
  const status = useConnectionsStore((s) => s.statuses[connectionId])
  const health = connectionHealth(status)
  const now = useNow(1000)
  const [showDetails, setShowDetails] = useState(false)
  const { busy, reconnect } = useReconnect(connectionId)
  const name = connection?.config.name ?? t('connectionLost.unknownConnection')

  const text =
    health.kind === 'lost'
      ? t('connectionLost.lostFor', { name, elapsed: formatElapsed(locale, now - health.since) })
      : health.kind === 'closed'
        ? t('connectionLost.closed', { name })
        : t('connectionLost.answering', { name })
  const details = message || (health.kind === 'closed' ? health.message : null)

  return (
    <div role="alert" className="h-full">
      <EmptyState
        icon={<WifiOffIcon />}
        tone="warning"
        title={t('connectionLost.title')}
        message={text}
      >
        {health.kind === 'ok' && onRetry ? (
          <Button variant="primary" onClick={onRetry}>
            {t('connectionLost.runAgain')}
          </Button>
        ) : (
          <Button variant="primary" disabled={busy} onClick={reconnect}>
            {busy ? t('connectionLost.reconnecting') : t('connectionLost.reconnect')}
          </Button>
        )}
        {details && (
          <Button aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}>
            {showDetails ? t('connectionLost.hideDetails') : t('connectionLost.details')}
          </Button>
        )}
        {details && showDetails && (
          <div className="w-full">
            <CodeBlock label={t('connectionLost.detailsLabel')}>{details}</CodeBlock>
          </div>
        )}
      </EmptyState>
    </div>
  )
}
