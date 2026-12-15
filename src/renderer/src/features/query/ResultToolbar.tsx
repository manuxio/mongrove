import { useTranslation } from 'react-i18next'
import { documentRange, lastPage } from '@shared/query/pagination'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import {
  CloseIcon,
  FirstPageIcon,
  LastPageIcon,
  LockIcon,
  NextPageIcon,
  PreviousPageIcon,
  RefreshIcon,
  SpinnerIcon,
  UnlockIcon
} from '../results/icons'
import { knownTotal, PAGE_SIZES, sameQuery, type QueryTabState, type ViewMode } from './state'

interface ResultToolbarProps {
  state: QueryTabState
  readOnly: boolean
  /** Read-only access (server mode): the lock cannot be lifted. */
  lockedByAccess?: boolean
  onRefresh: () => void
  onGoToPage: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  onCount: () => void
  onStopCount: () => void
  onViewModeChange: (mode: ViewMode) => void
}

/** Refresh, pagination, "Documents X to Y of N", Tree/Table switch and lock (§4). */
export function ResultToolbar({
  state,
  readOnly,
  lockedByAccess = false,
  onRefresh,
  onGoToPage,
  onPageSizeChange,
  onCount,
  onStopCount,
  onViewModeChange
}: ResultToolbarProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const { find, count } = state
  const result = find.result
  const busy = find.status === 'running'
  const page = result?.page ?? 0
  const total = knownTotal(state)
  const last = total === null ? null : lastPage(total, result?.pageSize ?? state.pageSize)
  const range = result ? documentRange(result.page, result.pageSize, result.documents.length) : null
  const countRunning = count.status === 'running' && sameQuery(count.query, result?.query ?? null)

  // While a query runs or after it failed, the shown documents are not its result: no
  // range, no count, no paging (only Refresh, to run it again).
  const stale = busy || find.status === 'error'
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
          value={String(result?.pageSize ?? state.pageSize)}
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
                  {count.status === 'error' && sameQuery(count.query, result?.query ?? null) && (
                    <span className="text-danger">{t('toolbar.countFailed')}</span>
                  )}
                  <Button
                    variant="link"
                    size="sm"
                    onClick={onCount}
                    title={t('toolbar.countTooltip')}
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
        <span
          role="status"
          title={
            lockedByAccess
              ? t('connections:access.readOnlyTooltip')
              : readOnly
                ? t('toolbar.readOnlyTooltip')
                : t('toolbar.editableTooltip')
          }
          className={`inline-flex h-control items-center gap-1.5 px-1.5 ${readOnly ? 'text-fg-muted' : 'text-warning'}`}
        >
          {readOnly ? <LockIcon className="size-3.5" /> : <UnlockIcon className="size-3.5" />}
          {readOnly ? t('toolbar.readOnly') : t('toolbar.editable')}
        </span>
      </ToolbarGroup>
    </Toolbar>
  )
}
