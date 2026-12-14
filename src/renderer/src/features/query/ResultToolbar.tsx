import { useTranslation } from 'react-i18next'
import { documentRange, lastPage } from '@shared/query/pagination'
import { IconButton } from '@renderer/components/ui/IconButton'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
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

  let rangeText: string | null = null
  if (result) {
    if (!range) rangeText = t('toolbar.rangeEmpty')
    else if (total !== null) {
      rangeText = t('toolbar.rangeOf', { from: range.first, to: range.last, total })
    } else rangeText = t('toolbar.range', { from: range.first, to: range.last })
  }

  const pageSizeOptions = PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))

  return (
    <div
      role="toolbar"
      aria-label={t('toolbar.label')}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-2 py-1.5"
    >
      <IconButton label={t('toolbar.refresh')} onClick={onRefresh} disabled={!result || busy}>
        <RefreshIcon />
      </IconButton>
      <IconButton
        label={t('toolbar.first')}
        onClick={() => onGoToPage(0)}
        disabled={!result || busy || page === 0}
      >
        <FirstPageIcon />
      </IconButton>
      <IconButton
        label={t('toolbar.previous')}
        onClick={() => onGoToPage(page - 1)}
        disabled={!result || busy || page === 0}
      >
        <PreviousPageIcon />
      </IconButton>
      <IconButton
        label={t('toolbar.next')}
        onClick={() => onGoToPage(page + 1)}
        disabled={!result || busy || !result.hasMore}
      >
        <NextPageIcon />
      </IconButton>
      <IconButton
        label={last === null ? t('toolbar.lastNeedsCount') : t('toolbar.last')}
        onClick={() => last !== null && onGoToPage(last)}
        disabled={!result || busy || last === null || page >= last}
      >
        <LastPageIcon />
      </IconButton>
      <Select
        ariaLabel={t('toolbar.pageSize')}
        value={String(result?.pageSize ?? state.pageSize)}
        onChange={(value) => onPageSizeChange(Number(value))}
        options={pageSizeOptions}
        disabled={busy}
        className="w-20"
      />
      {rangeText && (
        <span className="ml-1 text-fg-muted" aria-live="polite">
          {rangeText}
        </span>
      )}
      {result && total === null && (
        <span className="flex items-center gap-1 text-fg-muted">
          {countRunning ? (
            <>
              <SpinnerIcon className="size-3.5" />
              <span>{t('toolbar.counting')}</span>
              <IconButton label={t('toolbar.stopCount')} onClick={onStopCount} className="size-6">
                <CloseIcon className="size-3" />
              </IconButton>
            </>
          ) : (
            <>
              {count.status === 'error' && sameQuery(count.query, result.query) && (
                <span className="text-danger">{t('toolbar.countFailed')}</span>
              )}
              <button
                type="button"
                onClick={onCount}
                title={t('toolbar.countTooltip')}
                className="rounded px-1.5 py-0.5 text-accent-text hover:bg-hover"
              >
                {t('toolbar.count')}
              </button>
            </>
          )}
        </span>
      )}

      <div className="ml-auto flex items-center gap-2">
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
          title={readOnly ? t('toolbar.readOnlyTooltip') : t('toolbar.editableTooltip')}
          className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-fg"
        >
          {readOnly ? <LockIcon className="size-3.5" /> : <UnlockIcon className="size-3.5" />}
          {readOnly ? t('toolbar.readOnly') : t('toolbar.editable')}
        </span>
      </div>
    </div>
  )
}
