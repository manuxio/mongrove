import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Button } from '@renderer/components/ui/Button'
import { CheckIcon } from '@renderer/components/ui/icons'
import type { SavedConnection } from '@shared/types/connection'
import { DocumentDialogs } from '../documents/DocumentDialogs'
import { DocumentToolbar } from '../documents/DocumentToolbar'
import { LockedHint } from '../documents/LockedHint'
import { LockToggle } from '../documents/LockToggle'
import { useDocumentEditing } from '../documents/useDocumentEditing'
import { useTabLock } from '../documents/useTabLock'
import type { QueryTab } from '../tabs/types'
import { AutoRefreshButton } from '../auto-refresh/AutoRefreshButton'
import { HOLD_ATTRIBUTE } from '../auto-refresh/pause-conditions'
import { useViewKey } from '../auto-refresh/use-view-key'
import { CloseIcon, PlayIcon, SearchIcon, SpinnerIcon, StopIcon } from '../results/icons'
import { PartialResultBar } from '../results/PartialResultBar'
import { downloadStepMb } from '../results/read-page'
import { useSettingsStore } from '../settings/settings-store'
import { TableView } from '../results/TableView'
import { documentRoots } from '../results/tree-model'
import { TreeView, type TreeViewState } from '../results/TreeView'
import { EmptyResultState } from '../states/EmptyResultState'
import { ErrorState, RunningState } from './OperationStates'
import { ResultToolbar } from './ResultToolbar'
import { sameQuery, findLoadingMore, silentFindRunning, type CountState } from './state'
import { useOperationErrorText, type QueryController } from './use-query-controller'

interface ResultViewProps {
  controller: QueryController
  tab: QueryTab
  connection: SavedConnection | undefined
  /** Locked by the tab's lock or by read-only access. */
  readOnly: boolean
}

const NO_DOCUMENTS: readonly unknown[] = []

/**
 * The "Result" tab: toolbar, then the documents or the state of the query (mockup 14).
 * Documents can be selected, edited, deleted and copied (features/document-editing.md).
 */
export function ResultView({
  controller,
  tab,
  connection,
  readOnly
}: ResultViewProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const { state, update } = controller
  const { find, count } = state
  const result = find.result
  const typedConfirmation = connection?.config.appearance.typedConfirmation ?? false
  const lock = useTabLock(tab, connection)
  const editing = useDocumentEditing({
    tabId: tab.id,
    target: controller.target,
    result,
    documents: result?.documents ?? NO_DOCUMENTS,
    readOnly,
    typedConfirmation,
    reload: controller.reload
  })
  const shown = editing.page.shown
  // Auto-refresh reads the same page again: the table keeps its expanded cells.
  const pageKey = useViewKey(result)
  const loadingMore = findLoadingMore(state)
  const fading = find.status === 'running' && !silentFindRunning(state) && !loadingMore
  const stepMb = useSettingsStore(downloadStepMb)
  const partialBar =
    loadingMore ||
    (result?.partial === true &&
      !find.partialDismissed &&
      (find.status === 'done' || find.status === 'cancelled'))

  const roots = useMemo(
    () => (result ? documentRoots(shown, result.page * result.pageSize + 1) : []),
    [result, shown]
  )
  const onTreeStateChange = useCallback(
    (tree: TreeViewState) => update((s) => ({ ...s, tree })),
    [update]
  )

  // "Run count" on a query other than the shown one: its outcome is shown in a banner.
  const otherCount =
    result &&
    count.status !== 'idle' &&
    count.status !== 'cancelled' &&
    !sameQuery(count.query, result.query)
      ? count
      : null

  // A new query (not another page of the shown one) replaces the view with the running state.
  const runningNewQuery =
    find.status === 'running' && !sameQuery(find.request?.query ?? null, result?.query ?? null)

  let body: React.ReactNode
  if (runningNewQuery || (find.status === 'running' && !result)) {
    body = (
      <RunningState
        title={t('states.runningTitle')}
        onStop={controller.stop}
        startedAt={find.startedAt}
      />
    )
  } else if (find.status === 'error' && find.error) {
    body = (
      <ErrorState error={find.error} connectionId={tab.connectionId} onRetry={controller.run} />
    )
  } else if (!result) {
    body =
      find.status === 'cancelled' ? (
        <EmptyState
          icon={<StopIcon />}
          title={t('states.stoppedTitle')}
          message={t('states.stoppedMessage')}
        />
      ) : (
        <IdleState count={count} connectionId={tab.connectionId} />
      )
  } else if (result.documents.length === 0) {
    body =
      result.page > 0 ? (
        <EmptyState icon={<SearchIcon />} tone="accent" title={t('states.noResultsTitle')}>
          <Button variant="link" onClick={() => controller.goToPage(0)}>
            {t('states.noResultsPage')}
          </Button>
        </EmptyState>
      ) : (
        <EmptyResultState
          target={controller.target}
          filter={result.query.filter}
          message={t('states.noResultsMessage', { ms: result.durationMs })}
          onUseFilter={(filter) => controller.loadQuery({ ...result.query, filter }, { run: true })}
        />
      )
  } else {
    body = (
      <div
        className={`h-full min-h-0 ${fading ? 'opacity-60' : ''}`}
        aria-busy={fading}
        {...{ [HOLD_ATTRIBUTE]: '' }}
      >
        {state.viewMode === 'tree' ? (
          <TreeView
            roots={roots}
            ariaLabel={t('tree.label')}
            state={state.tree}
            onStateChange={onTreeStateChange}
            documents={editing.handlers}
          />
        ) : (
          <TableView
            documents={shown}
            pageKey={pageKey}
            ariaLabel={t('table.label')}
            handlers={editing.handlers}
          />
        )}
      </div>
    )
  }

  return (
    // Ctrl+N, Enter and Delete work from the toolbar and from the documents view.
    <div className="flex h-full min-h-0 flex-col" onKeyDown={editing.onKeyDown}>
      <ResultToolbar
        state={state}
        documentActions={result ? <DocumentToolbar {...editing.toolbar} /> : undefined}
        lock={<LockToggle lock={lock} />}
        autoRefresh={<AutoRefreshButton control={controller.autoRefresh} />}
        onRefresh={controller.refresh}
        onGoToPage={controller.goToPage}
        onPageSizeChange={controller.setPageSize}
        onCount={controller.countShown}
        onStopCount={controller.stopCount}
        onViewModeChange={(viewMode) => update((s) => ({ ...s, viewMode }))}
      />
      {editing.lockedHint && <LockedHint lock={lock} onDismiss={editing.dismissLockedHint} />}
      {otherCount && <CountBanner count={otherCount} onDismiss={controller.stopCount} />}
      {result && partialBar && (
        <PartialResultBar
          loading={loadingMore}
          documents={result.documents.length}
          bytes={result.bytes ?? 0}
          stepMb={stepMb}
          onLoadMore={controller.loadMore}
          onDismiss={() => update((s) => ({ ...s, find: { ...s.find, partialDismissed: true } }))}
          onStop={controller.stop}
        />
      )}
      <div className="min-h-0 flex-1">{body}</div>
      <DocumentDialogs
        tabId={tab.id}
        target={controller.target}
        environment={connection?.config.appearance.environment ?? 'none'}
        typedConfirmation={typedConfirmation}
        editing={editing}
      />
    </div>
  )
}

/** Before the first run; shows the result of "Run count" when there is one. */
function IdleState({
  count,
  connectionId
}: {
  count: CountState
  connectionId: string
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: tq } = useTranslation('query')
  if (count.status === 'running') {
    return (
      <div role="status" className="h-full">
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={tq('count.running')} />
      </div>
    )
  }
  if (count.status === 'done' && count.value !== null) {
    return (
      <EmptyState
        icon={<CheckIcon />}
        tone="accent"
        title={tq('count.result', { count: count.value })}
        message={t('states.idleMessage')}
      />
    )
  }
  if (count.status === 'error' && count.error) {
    return <ErrorState title={tq('count.failed')} error={count.error} connectionId={connectionId} />
  }
  return (
    <EmptyState
      icon={<PlayIcon />}
      title={t('states.idleTitle')}
      message={t('states.idleMessage')}
    />
  )
}

/** Outcome of "Run count" on a query other than the shown one. */
function CountBanner({
  count,
  onDismiss
}: {
  count: CountState
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation('query')
  const { t: tr } = useTranslation('results')
  const errorText = useOperationErrorText()
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-1.5"
    >
      {count.status === 'running' && <SpinnerIcon className="size-3.5 text-accent" />}
      <span className={count.status === 'error' ? 'text-danger' : 'text-fg'}>
        {count.status === 'running'
          ? t('count.running')
          : count.status === 'error' && count.error
            ? `${t('count.failed')} ${errorText(count.error).detail ?? errorText(count.error).title}`
            : t('count.result', { count: count.value ?? 0 })}
      </span>
      {count.status === 'running' && (
        <IconButton label={tr('toolbar.stopCount')} onClick={onDismiss} className="size-6">
          <CloseIcon className="size-3" />
        </IconButton>
      )}
    </div>
  )
}
