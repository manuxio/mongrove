import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { useSavedConnection } from '../connections/store'
import { useTabLock } from '../documents/useTabLock'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import type { ServerStatusTab } from '../tabs/types'
import { CurrentOpsPanel } from './CurrentOpsPanel'
import { decodePayload } from './decode'
import { DocumentDialog } from './DocumentDialog'
import { IndicatorCards } from './IndicatorCards'
import { computeRates } from './metrics'
import { OpsChart } from './OpsChart'
import { ReplicaSetPanel } from './ReplicaSetPanel'
import { StatusErrorLine, StatusErrorState } from './StatusErrorState'
import { StatusHeader } from './StatusHeader'
import { StatusToolbar } from './StatusToolbar'
import { useServerStatusStore, useServerStatusTabState } from './store'
import { useServerStatus } from './use-server-status'

/**
 * Server status of a connection (PROJECT.md §12, features/server-status.md, mockup 06):
 * header, indicators, operations/s chart, replica set members and current operations,
 * refreshed automatically. F5 (focus in the tab) refreshes.
 */
export function ServerStatusTabView({ tab }: { tab: ServerStatusTab }): React.JSX.Element {
  const { t } = useTranslation(['serverStatus', 'connections', 'indexes'])
  const connection = useSavedConnection(tab.connectionId)
  const name = connection?.config.name ?? ''
  const lock = useTabLock(tab, connection)
  const data = useServerStatus(tab.id, tab.connectionId)
  const { samples, opsFilter, includeIdle } = useServerStatusTabState(tab.id)
  const rates = useMemo(() => computeRates(samples), [samples])
  const [rawOpen, setRawOpen] = useState(false)
  const snapshot = data.overview.data
  const update = useServerStatusStore((s) => s.update)

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    data.refresh()
  }

  const killLockedReason = lock.writable
    ? t('ops.killLocked')
    : t('connections:access.readOnlyTooltip')

  return (
    <div
      role="region"
      aria-label={t('tab.label', { connection: name })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 overflow-auto px-4 pt-2 pb-4"
    >
      <StatusToolbar
        tabId={tab.id}
        updatedAt={data.overview.updatedAt}
        lock={lock}
        onRefresh={data.refresh}
        onRaw={() => setRawOpen(true)}
      />
      {snapshot === null ? (
        data.overview.error ? (
          <div className="min-h-72">
            <StatusErrorState error={data.overview.error} onRetry={data.refresh} />
          </div>
        ) : (
          <div className="min-h-72">
            <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('state.loading')} />
          </div>
        )
      ) : (
        <>
          <StatusHeader name={name} snapshot={snapshot} />
          {data.overview.error && <StatusErrorLine error={data.overview.error} />}
          <IndicatorCards snapshot={snapshot} rates={rates} />
          <div
            className={`grid grid-cols-1 gap-3 ${snapshot.replication ? 'xl:grid-cols-[3fr_2fr]' : ''}`}
          >
            <OpsChart rates={rates} />
            {snapshot.replication && <ReplicaSetPanel info={snapshot.replication} />}
          </div>
        </>
      )}
      <CurrentOpsPanel
        connectionId={tab.connectionId}
        ops={data.ops}
        filter={opsFilter}
        onFilterChange={(filter) => update(tab.id, (s) => ({ ...s, opsFilter: filter }))}
        includeIdle={{
          value: includeIdle,
          onChange: (value) => update(tab.id, (s) => ({ ...s, includeIdle: value }))
        }}
        killLocked={lock.readOnly}
        killLockedReason={killLockedReason}
        createLocked={lock.readOnly}
        typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
        onKilled={data.refresh}
      />
      <RawStatusDialog connectionId={tab.connectionId} open={rawOpen} onOpenChange={setRawOpen} />
    </div>
  )
}

/** *Raw serverStatus*: the full output in the results tree view. */
function RawStatusDialog({
  connectionId,
  open,
  onOpenChange
}: {
  connectionId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element | null {
  // Mounted only while open: every opening loads a fresh output.
  if (!open) return null
  return <RawStatusContent connectionId={connectionId} onOpenChange={onOpenChange} />
}

function RawStatusContent({
  connectionId,
  onOpenChange
}: {
  connectionId: string
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const [value, setValue] = useState<unknown>(null)
  const [error, setError] = useState<ErrorInfo | null>(null)
  useEffect(() => {
    let cancelled = false
    window.api.serverStatus.raw(connectionId).then(
      (payload) => {
        if (!cancelled) setValue(decodePayload(payload))
      },
      (err: unknown) => {
        if (!cancelled) setError(toErrorInfo(err))
      }
    )
    return () => {
      cancelled = true
    }
  }, [connectionId])
  return (
    <DocumentDialog open onOpenChange={onOpenChange} title={t('raw.title')} value={value}>
      {error && <StatusErrorLine error={error} />}
    </DocumentDialog>
  )
}
