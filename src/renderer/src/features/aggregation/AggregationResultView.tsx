import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { documentRange, lastPage } from '@shared/query/pagination'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { CheckIcon } from '@renderer/components/ui/icons'
import { IconButton } from '@renderer/components/ui/IconButton'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { LockToggle } from '../documents/LockToggle'
import type { TabLock } from '../documents/useTabLock'
import { ErrorState, RunningState } from '../query/OperationStates'
import { PAGE_SIZES, type ViewMode } from '../query/state'
import { useOperationErrorText } from '../query/use-query-controller'
import {
  CloseIcon,
  FirstPageIcon,
  LastPageIcon,
  NextPageIcon,
  PlayIcon,
  PreviousPageIcon,
  RefreshIcon,
  SearchIcon,
  SpinnerIcon,
  StopIcon
} from '../results/icons'
import { PartialResultBar } from '../results/PartialResultBar'
import { downloadStepMb } from '../results/read-page'
import { useSettingsStore } from '../settings/settings-store'
import { TableView } from '../results/TableView'
import { documentRoots } from '../results/tree-model'
import { TreeView, type TreeViewState } from '../results/TreeView'
import { AutoRefreshButton } from '../auto-refresh/AutoRefreshButton'
import type { AutoRefreshControl } from '../auto-refresh/use-auto-refresh'
import { useViewKey } from '../auto-refresh/use-view-key'
import {
  knownTotal,
  runLoadingMore,
  sameStages,
  silentRunRunning,
  type AggregationTabState
} from './state'
import type { AggregationController } from './use-aggregation-controller'

/**
 * The Result tab of the aggregation editor: the same Tree / Table views and pagination as the
 * query tab (§4), read-only (aggregation results are not documents of the collection), and
 * the outcome of a `$out` / `$merge` run.
 */
export function AggregationResultView({
  controller,
  lock
}: {
  controller: AggregationController
  lock: TabLock
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: ta } = useTranslation('aggregation')
  const { state, update } = controller
  const { run, count } = state
  const result = run.result
  // Auto-refresh reads the same page again: the table keeps its expanded cells.
  const pageKey = useViewKey(result)
  const loadingMore = runLoadingMore(state)
  const fading = run.status === 'running' && !silentRunRunning(state) && !loadingMore
  const stepMb = useSettingsStore(downloadStepMb)
  const partialBar =
    loadingMore ||
    (result?.partial === true &&
      !run.partialDismissed &&
      (run.status === 'done' || run.status === 'cancelled'))

  const roots = useMemo(
    () => (result ? documentRoots(result.documents, result.firstIndex + 1) : []),
    [result]
  )
  const onTreeStateChange = useCallback(
    (tree: TreeViewState) => update((s) => ({ ...s, tree })),
    [update]
  )

  // "Run count" on a pipeline other than the shown one: its outcome is shown in a banner.
  const otherCount =
    count.status !== 'idle' &&
    count.status !== 'cancelled' &&
    !sameStages(count.stages, result?.stages ?? null)
      ? count
      : null

  const runningNew =
    run.status === 'running' &&
    (run.request?.write === true ||
      !sameStages(run.request?.stages ?? null, result?.stages ?? null))

  let body: React.ReactNode
  if (runningNew || (run.status === 'running' && !result)) {
    body = (
      <RunningState
        title={run.request?.write ? ta('result.writing') : ta('result.running')}
        onStop={controller.stop}
      />
    )
  } else if (run.status === 'error' && run.error) {
    body = (
      <ErrorState
        title={ta('result.failed')}
        error={run.error}
        connectionId={controller.target.connectionId}
      />
    )
  } else if (run.written) {
    body = (
      <EmptyState
        icon={<CheckIcon />}
        tone="accent"
        title={ta('result.writtenTitle')}
        message={ta('result.writtenMessage', {
          target: run.written.target,
          ms: run.written.durationMs
        })}
      />
    )
  } else if (!result) {
    body =
      run.status === 'cancelled' ? (
        <EmptyState
          icon={<StopIcon />}
          title={ta('result.stoppedTitle')}
          message={ta('result.stoppedMessage')}
        />
      ) : (
        <EmptyState
          icon={<PlayIcon />}
          title={ta('result.idleTitle')}
          message={ta('result.idleMessage')}
        />
      )
  } else if (result.documents.length === 0) {
    body =
      result.page > 0 ? (
        <EmptyState icon={<SearchIcon />} tone="accent" title={ta('result.emptyTitle')}>
          <Button variant="link" onClick={() => controller.goToPage(0)}>
            {t('states.noResultsPage')}
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={<SearchIcon />}
          tone="accent"
          title={ta('result.emptyTitle')}
          message={ta('result.emptyMessage', { ms: result.durationMs })}
        />
      )
  } else {
    body = (
      <div className={`h-full min-h-0 ${fading ? 'opacity-60' : ''}`} aria-busy={fading}>
        {state.viewMode === 'tree' ? (
          <TreeView
            roots={roots}
            ariaLabel={t('tree.label')}
            state={state.tree}
            onStateChange={onTreeStateChange}
          />
        ) : (
          <TableView documents={result.documents} pageKey={pageKey} ariaLabel={t('table.label')} />
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ResultToolbar
        state={state}
        lock={<LockToggle lock={lock} />}
        autoRefresh={controller.autoRefresh}
        onRefresh={controller.refresh}
        onGoToPage={controller.goToPage}
        onPageSizeChange={controller.setPageSize}
        onCount={controller.countShown}
        onStopCount={controller.stopCount}
        onViewModeChange={(viewMode) => update((s) => ({ ...s, viewMode }))}
      />
      {otherCount && <CountBanner state={state} onStop={controller.stopCount} />}
      {result && partialBar && (
        <PartialResultBar
          loading={loadingMore}
          documents={result.documents.length}
          bytes={result.bytes ?? 0}
          stepMb={stepMb}
          note={ta('result.runsAgain')}
          onLoadMore={controller.loadMore}
          onDismiss={() => update((s) => ({ ...s, run: { ...s.run, partialDismissed: true } }))}
          onStop={controller.stop}
        />
      )}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  )
}

interface ResultToolbarProps {
  state: AggregationTabState
  lock: React.ReactNode
  autoRefresh: AutoRefreshControl
  onRefresh: () => void
  onGoToPage: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  onCount: () => void
  onStopCount: () => void
  onViewModeChange: (mode: ViewMode) => void
}

/** Refresh, pagination, "Documents X to Y of N", Tree / Table and the tab lock. */
function ResultToolbar({
  state,
  lock,
  autoRefresh,
  onRefresh,
  onGoToPage,
  onPageSizeChange,
  onCount,
  onStopCount,
  onViewModeChange
}: ResultToolbarProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: ta } = useTranslation('aggregation')
  const { run, count } = state
  const result = run.result
  // An auto-refresh run keeps the page usable (its spinner is in the Auto-refresh button).
  const busy = run.status === 'running' && !silentRunRunning(state)
  const page = result?.page ?? 0
  const total = knownTotal(state)
  const last = total === null ? null : lastPage(total, result?.pageSize ?? state.pageSize)
  const range = result ? documentRange(result.page, result.pageSize, result.documents.length) : null
  const countRunning =
    count.status === 'running' && sameStages(count.stages, result?.stages ?? null)
  const stale = busy || run.status === 'error'
  let rangeText: string | null = null
  if (result && !stale) {
    if (!range) rangeText = t('toolbar.rangeEmpty')
    else if (total !== null) {
      rangeText = t('toolbar.rangeOf', { from: range.first, to: range.last, total })
    } else rangeText = t('toolbar.range', { from: range.first, to: range.last })
  }
  const canPage = !!result && !stale
  const pageSizeOptions = PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))

  return (
    <Toolbar label={t('toolbar.label')} bordered>
      <ToolbarGroup>
        <IconButton label={t('toolbar.refresh')} onClick={onRefresh} disabled={!result || busy}>
          <RefreshIcon />
        </IconButton>
        <AutoRefreshButton control={autoRefresh} />
        <IconButton
          label={t('toolbar.first')}
          onClick={() => onGoToPage(0)}
          disabled={!canPage || page === 0}
        >
          <FirstPageIcon />
        </IconButton>
        <IconButton
          label={t('toolbar.previous')}
          onClick={() => onGoToPage(page - 1)}
          disabled={!canPage || page === 0}
        >
          <PreviousPageIcon />
        </IconButton>
        <IconButton
          label={t('toolbar.next')}
          onClick={() => onGoToPage(page + 1)}
          disabled={!canPage || !result.hasMore}
        >
          <NextPageIcon />
        </IconButton>
        <IconButton
          label={last === null ? t('toolbar.lastNeedsCount') : t('toolbar.last')}
          onClick={() => last !== null && onGoToPage(last)}
          disabled={!canPage || last === null || page >= last}
        >
          <LastPageIcon />
        </IconButton>
        <Select
          ariaLabel={t('toolbar.pageSize')}
          value={String(state.pageSize)}
          onChange={(value) => onPageSizeChange(Number(value))}
          options={pageSizeOptions}
          disabled={busy}
          className="ml-1 w-20"
        />
      </ToolbarGroup>
      {rangeText && (
        <ToolbarGroup>
          <span className="text-fg-muted" aria-live="polite">
            {rangeText}
          </span>
          {total === null && (
            <span className="flex items-center gap-1 text-fg-muted">
              {countRunning ? (
                <>
                  <SpinnerIcon className="size-3.5" />
                  <span>{t('toolbar.counting')}</span>
                  <IconButton size="xs" label={t('toolbar.stopCount')} onClick={onStopCount}>
                    <CloseIcon />
                  </IconButton>
                </>
              ) : (
                <>
                  {count.status === 'error' && sameStages(count.stages, result?.stages ?? null) && (
                    <span className="text-danger">{t('toolbar.countFailed')}</span>
                  )}
                  <Button
                    variant="link"
                    size="sm"
                    onClick={onCount}
                    title={ta('result.countTooltip')}
                  >
                    {t('toolbar.count')}
                  </Button>
                </>
              )}
            </span>
          )}
        </ToolbarGroup>
      )}
      <ToolbarSpacer />
      <ToolbarGroup className="gap-2">
        <SegmentedControl<ViewMode>
          ariaLabel={t('toolbar.viewLabel')}
          value={state.viewMode}
          onChange={onViewModeChange}
          options={[
            { value: 'tree', label: t('toolbar.tree') },
            { value: 'table', label: t('toolbar.table') }
          ]}
        />
        {lock}
      </ToolbarGroup>
    </Toolbar>
  )
}

/** Outcome of "Run count" on a pipeline other than the shown one. */
function CountBanner({
  state,
  onStop
}: {
  state: AggregationTabState
  onStop: () => void
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { t: tr } = useTranslation('results')
  const errorText = useOperationErrorText()
  const { count } = state
  const error = count.status === 'error' && count.error ? errorText(count.error) : null
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-1.5"
    >
      {count.status === 'running' && <SpinnerIcon className="size-3.5 text-accent" />}
      <span className={error ? 'text-danger' : 'text-fg'}>
        {count.status === 'running'
          ? t('count.running')
          : error
            ? `${t('count.failed')} ${error.detail ?? error.title}`
            : t('count.result', { count: count.value ?? 0 })}
      </span>
      {count.status === 'running' && (
        <IconButton label={tr('toolbar.stopCount')} onClick={onStop} className="size-6">
          <CloseIcon className="size-3" />
        </IconButton>
      )}
    </div>
  )
}
