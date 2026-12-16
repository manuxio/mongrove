import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CurrentOpResponse,
  ProfilerStatus,
  SlowQueriesResponse,
  SlowQueryEntry
} from '@shared/types/server-status'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InfoIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { useSavedConnection } from '../../connections/store'
import { LockToggle } from '../../documents/LockToggle'
import { useTabLock } from '../../documents/useTabLock'
import { toErrorInfo, type ErrorInfo } from '../../explorer/errors'
import { RefreshIcon } from '../../results/icons'
import { useTabsStore } from '../../tabs/store'
import type { ProfilerTab } from '../../tabs/types'
import { CurrentOpsPanel } from '../CurrentOpsPanel'
import { EMPTY_OPS_FILTER, type CurrentOpsFilter } from '../current-ops'
import { StatusErrorLine, StatusErrorState } from '../StatusErrorState'
import type { Polled } from '../use-server-status'
import { ProfilerLevelControl } from './ProfilerLevelControl'
import {
  DEFAULT_SLOW_QUERY_FILTERS,
  runningThresholdSecs,
  slowQueriesRequest,
  type SlowQueryFilters
} from './profiler-model'
import { SlowQueriesTable } from './SlowQueriesTable'
import { SlowQueryDetailsDialog } from './SlowQueryDetailsDialog'
import { SlowQueryFiltersBar } from './SlowQueryFiltersBar'

type Load<T> =
  | { state: 'loading'; previous: T | null }
  | { state: 'ready'; data: T }
  | { state: 'error'; error: ErrorInfo }

/** Refresh of "slow operations running now" while profiling is off. */
const RUNNING_REFRESH_MS = 5000

/**
 * Profiler and slow queries of a database (PROJECT.md §19, features/profiler.md): level and
 * slowms, `system.profile` entries with details and index suggestions; while profiling is
 * off, the operations of the database running longer than slowms.
 */
export function ProfilerTabView({ tab }: { tab: ProfilerTab }): React.JSX.Element {
  const { t } = useTranslation(['serverStatus', 'connections', 'indexes'])
  const connection = useSavedConnection(tab.connectionId)
  const lock = useTabLock(tab, connection)
  const typedConfirmation = connection?.config.appearance.typedConfirmation ?? false
  const { connectionId, database } = tab
  const [status, setStatus] = useState<Load<ProfilerStatus>>({ state: 'loading', previous: null })
  const [slow, setSlow] = useState<Load<SlowQueriesResponse>>({ state: 'loading', previous: null })
  const [filters, setFilters] = useState<SlowQueryFilters>(DEFAULT_SLOW_QUERY_FILTERS)
  const [details, setDetails] = useState<SlowQueryEntry | null>(null)

  /** Fetches the status (no state change before the answer). */
  const fetchStatus = useCallback(
    (): Promise<void> =>
      window.api.profiler.status({ connectionId, database }).then(
        (data) => setStatus({ state: 'ready', data }),
        (error: unknown) => setStatus({ state: 'error', error: toErrorInfo(error) })
      ),
    [connectionId, database]
  )

  const loadStatus = useCallback(() => {
    setStatus((s) => ({ state: 'loading', previous: s.state === 'ready' ? s.data : null }))
    void fetchStatus()
  }, [fetchStatus])

  const loadSlow = useCallback(async () => {
    setSlow((s) => ({ state: 'loading', previous: s.state === 'ready' ? s.data : null }))
    try {
      const data = await window.api.profiler.slowQueries(
        slowQueriesRequest({ connectionId, database }, filters)
      )
      setSlow({ state: 'ready', data })
    } catch (error) {
      setSlow({ state: 'error', error: toErrorInfo(error) })
    }
  }, [connectionId, database, filters])

  // The initial state is already `loading`.
  useEffect(() => {
    void fetchStatus()
  }, [fetchStatus])
  // Filters typed in the fields reload after a short pause.
  useEffect(() => {
    const timer = window.setTimeout(() => void loadSlow(), 300)
    return () => window.clearTimeout(timer)
  }, [loadSlow])

  const refresh = (): void => {
    loadStatus()
    void loadSlow()
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    refresh()
  }

  const current =
    status.state === 'ready' ? status.data : status.state === 'loading' ? status.previous : null
  const lockedReason = lock.writable
    ? t('profiler.locked')
    : t('connections:access.readOnlyTooltip')
  const slowData =
    slow.state === 'ready' ? slow.data : slow.state === 'loading' ? slow.previous : null

  return (
    <div
      role="region"
      aria-label={t('profiler.label', { database })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 overflow-auto px-4 pt-2 pb-4"
    >
      <Toolbar label={t('profiler.toolbar')} className="px-0">
        <ToolbarGroup>
          <Button variant="ghost" onClick={refresh}>
            <RefreshIcon className="size-3.5" />
            {t('toolbar.refresh')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => useTabsStore.getState().openServerStatusTab(connectionId)}
          >
            {t('profiler.openServerStatus')}
          </Button>
        </ToolbarGroup>
        <ToolbarSpacer />
        <ToolbarGroup>
          <LockToggle lock={lock} />
        </ToolbarGroup>
      </Toolbar>

      {status.state === 'error' ? (
        <div className="min-h-64">
          <StatusErrorState error={status.error} onRetry={loadStatus} />
        </div>
      ) : current === null ? (
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('state.loading')} />
      ) : (
        <ProfilerLevelControl
          // A new status from the server resets the form.
          key={`${current.level}:${current.slowms}`}
          connectionId={connectionId}
          database={database}
          status={current}
          locked={lock.readOnly}
          lockedReason={lockedReason}
          typedConfirmation={typedConfirmation}
          onChanged={(next) => {
            setStatus({ state: 'ready', data: next })
            void loadSlow()
          }}
        />
      )}

      {current?.level === 0 && (
        <RunningSlowOps
          connectionId={connectionId}
          database={database}
          slowms={current.slowms}
          killLocked={lock.readOnly}
          killLockedReason={lockedReason}
          typedConfirmation={typedConfirmation}
        />
      )}

      <section
        aria-label={t('slow.title')}
        className="flex min-w-0 flex-col gap-2 rounded-panel border border-border bg-surface py-3"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4">
          <h3 className="font-semibold text-fg">{t('slow.title')}</h3>
          {slowData && (
            <span className="text-ui-sm text-fg-muted">
              {t('slow.count', { count: slowData.entries.length })}
            </span>
          )}
        </div>
        <div className="px-4">
          <SlowQueryFiltersBar filters={filters} onChange={setFilters} />
        </div>
        {slow.state === 'error' ? (
          <div className="px-4">
            <StatusErrorLine error={slow.error} />
          </div>
        ) : slowData === null ? (
          <p className="px-4 text-fg-muted">{t('state.loading')}</p>
        ) : slowData.entries.length === 0 ? (
          <EmptyState
            icon={<InfoIcon />}
            title={t('slow.emptyTitle')}
            message={current?.level === 0 ? t('slow.emptyOff') : t('slow.emptyOn')}
          />
        ) : (
          <SlowQueriesTable entries={slowData.entries} onDetails={setDetails} />
        )}
      </section>

      <SlowQueryDetailsDialog
        entry={details}
        connectionId={connectionId}
        createLocked={lock.readOnly}
        onClose={() => setDetails(null)}
      />
    </div>
  )
}

/**
 * While profiling is off: the operations of this database running now for longer than
 * slowms (from `$currentOp`), refreshed every 5 s.
 */
function RunningSlowOps({
  connectionId,
  database,
  slowms,
  killLocked,
  killLockedReason,
  typedConfirmation
}: {
  connectionId: string
  database: string
  slowms: number
  killLocked: boolean
  killLockedReason: string
  typedConfirmation: boolean
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const [ops, setOps] = useState<Polled<CurrentOpResponse>>({
    data: null,
    error: null,
    updatedAt: null
  })
  const [filter, setFilter] = useState<CurrentOpsFilter>({
    ...EMPTY_OPS_FILTER,
    ns: database,
    minSecs: runningThresholdSecs(slowms)
  })
  const load = useCallback(async () => {
    try {
      const data = await window.api.serverStatus.currentOp({ connectionId, includeIdle: false })
      setOps({ data, error: null, updatedAt: Date.now() })
    } catch (error) {
      setOps((previous) => ({ ...previous, error: toErrorInfo(error) }))
    }
  }, [connectionId])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), RUNNING_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load])

  return (
    <CurrentOpsPanel
      title={t('profiler.runningTitle')}
      connectionId={connectionId}
      ops={ops}
      filter={filter}
      onFilterChange={setFilter}
      killLocked={killLocked}
      killLockedReason={killLockedReason}
      createLocked={killLocked}
      typedConfirmation={typedConfirmation}
      onKilled={() => void load()}
    />
  )
}
