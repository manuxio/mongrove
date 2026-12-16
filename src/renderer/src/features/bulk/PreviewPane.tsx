import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatShellValue } from '@shared/query/shell-format'
import type { BulkKind, BulkSampleOrder } from '@shared/types/bulk'
import { Badge } from '@renderer/components/ui/Badge'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { cx } from '@renderer/components/ui/cx'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { IconButton } from '@renderer/components/ui/IconButton'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  SpinnerIcon
} from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import { useOperationErrorText } from '../query/use-query-controller'
import { RefreshIcon } from '../results/icons'
import { DiffView } from './DiffView'
import {
  computedWarnings,
  diffLines,
  documentLines,
  previewSummary,
  type PreviewSample
} from './preview-model'
import type { PreviewState } from './use-auto-preview'

interface PreviewPaneProps {
  kind: BulkKind
  preview: PreviewState
  /** The inputs are valid: a preview can be computed. */
  ready: boolean
  computedPaths: readonly string[]
  sampleOrder: BulkSampleOrder
  onSampleOrderChange: (order: BulkSampleOrder) => void
  onRefresh: () => void
  /** Shown above everything once the change ran. */
  result?: ReactNode
  /** Alt+← / Alt+→ anywhere in the editor: each new request moves by `by`. */
  navigate: { by: -1 | 1; request: number }
}

function Tile({
  label,
  value,
  tone = 'neutral',
  title
}: {
  label: string
  value: ReactNode
  tone?: 'neutral' | 'warning' | 'danger'
  title?: string
}): React.JSX.Element {
  return (
    <div
      title={title}
      className="flex min-w-0 flex-col gap-0.5 rounded-control border border-border bg-surface px-3 py-2"
    >
      <span className="truncate text-ui-sm text-fg-muted">{label}</span>
      <span
        className={cx(
          'truncate text-ui-lg font-semibold',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-danger'
        )}
      >
        {value}
      </span>
    </div>
  )
}

/** The preview column (features/bulk-changes.md, "Preview"). */
export function PreviewPane({
  kind,
  preview,
  ready,
  computedPaths,
  sampleOrder,
  onSampleOrderChange,
  onRefresh,
  result,
  navigate
}: PreviewPaneProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const errorText = useOperationErrorText()
  const [index, setIndex] = useState(0)
  const [showAll, setShowAll] = useState(false)

  const done =
    preview.status === 'done' ? preview : preview.status === 'running' ? preview.last : null
  const samples: readonly PreviewSample[] = useMemo(() => done?.samples ?? [], [done])
  const warnings = useMemo(() => computedWarnings(samples, computedPaths), [samples, computedPaths])
  const summary = useMemo(() => previewSummary(samples, warnings), [samples, warnings])
  const current = samples[Math.min(index, Math.max(samples.length - 1, 0))]
  const shownIndex = Math.min(index, Math.max(samples.length - 1, 0))
  const idText =
    current && '_id' in current.before ? `_id: ${formatShellValue(current.before['_id'])}` : null
  const lines = useMemo(() => {
    if (!current) return []
    if (kind === 'delete') return documentLines(current.before)
    return current.after ? diffLines(current.before, current.after, showAll) : []
  }, [current, kind, showAll])
  const running = preview.status === 'running'

  const move = (by: number): void => {
    if (samples.length === 0) return
    setIndex((shownIndex + by + samples.length) % samples.length)
  }
  const [seenNavigation, setSeenNavigation] = useState(navigate.request)
  if (navigate.request !== seenNavigation) {
    setSeenNavigation(navigate.request)
    move(navigate.by)
  }

  const changesOf = (sample: PreviewSample): number | null =>
    sample.after ? diffLines(sample.before, sample.after, false).length : null

  let body: ReactNode
  if (preview.status === 'error') {
    const text = errorText(preview.error)
    body = (
      <div className="flex flex-col gap-2">
        <InlineStatus tone="danger" role="alert">
          {text.title}
        </InlineStatus>
        {text.detail && <CodeBlock>{text.detail}</CodeBlock>}
      </div>
    )
  } else if (!done) {
    body = (
      <EmptyState
        icon={running ? <SpinnerIcon /> : <SearchIcon />}
        tone="accent"
        title={running ? t('preview.running') : t('preview.idleTitle')}
        message={running ? undefined : ready ? undefined : t('preview.idle')}
      />
    )
  } else if (samples.length === 0) {
    body = <EmptyState icon={<SearchIcon />} title={t('preview.noSamples')} />
  } else {
    const response = done.response
    const changes = current ? changesOf(current) : null
    body = (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          <Tile
            label={t('preview.matched')}
            value={t('preview.number', { value: response.matchedCount })}
          />
          {kind === 'update' ? (
            <>
              <Tile
                label={t('preview.changedTile')}
                value={t('preview.changedValue', {
                  changed: summary.changed,
                  total: summary.previewed
                })}
              />
              <Tile
                label={t('preview.fields')}
                value={
                  <span className="font-mono text-ui">
                    {summary.fields.length > 0 ? summary.fields.join(', ') : t('preview.noFields')}
                  </span>
                }
                title={summary.fields.join(', ')}
              />
              <Tile
                label={t('preview.problems')}
                value={t('preview.number', { value: summary.problems })}
                tone={summary.problems > 0 ? 'warning' : 'neutral'}
              />
            </>
          ) : (
            <Tile
              label={t('preview.sampleTile')}
              value={t('preview.number', { value: samples.length })}
            />
          )}
        </div>

        {response.emptyFilter && (
          <InlineStatus tone="warning" className="font-semibold">
            {t('filter.empty')}
          </InlineStatus>
        )}
        {response.issue && (
          <InlineStatus tone="warning">
            {t(response.issue.code, { detail: response.issue.detail ?? '' })}
          </InlineStatus>
        )}

        <div className="flex flex-col overflow-hidden rounded-panel border border-border bg-surface">
          <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-2 py-1">
            <div className="flex items-center">
              <IconButton
                size="sm"
                label={t('preview.previous')}
                onClick={() => move(-1)}
                disabled={samples.length < 2}
              >
                <ChevronLeftIcon />
              </IconButton>
              <span aria-live="polite" className="px-1 text-ui-sm whitespace-nowrap text-fg-muted">
                {t('preview.document', { index: shownIndex + 1, total: samples.length })}
              </span>
              <IconButton
                size="sm"
                label={t('preview.next')}
                onClick={() => move(1)}
                disabled={samples.length < 2}
              >
                <ChevronRightIcon />
              </IconButton>
            </div>
            {idText !== null && (
              <span
                className="min-w-0 flex-1 truncate font-mono text-ui-sm text-fg-muted"
                title={idText}
              >
                {idText}
              </span>
            )}
            {current?.error ? (
              <Badge tone="danger">{t('preview.error')}</Badge>
            ) : kind === 'delete' ? (
              <Badge tone="danger">{t('preview.willDelete')}</Badge>
            ) : changes !== null ? (
              <Badge tone={changes > 0 ? 'accent' : 'neutral'}>
                {t('preview.changes', { count: changes })}
              </Badge>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 px-3 py-2">
            {kind === 'update' && (
              <div className="flex justify-end">
                <div className="text-ui-sm">
                  <Switch
                    checked={showAll}
                    onCheckedChange={setShowAll}
                    label={t('preview.showAll')}
                  />
                </div>
              </div>
            )}
            {current?.error ? (
              <div className="flex flex-col gap-2 py-1">
                <InlineStatus tone="danger">{t('preview.sampleError')}</InlineStatus>
                <CodeBlock>{current.error.message}</CodeBlock>
              </div>
            ) : kind === 'update' && current && !current.after ? (
              <p className="py-2 text-fg-muted">{t('preview.afterUnavailable')}</p>
            ) : lines.length === 0 ? (
              <p className="py-2 text-fg-muted">{t('preview.unchangedDoc')}</p>
            ) : (
              <DiffView
                lines={lines}
                mode={kind}
                label={kind === 'delete' ? t('preview.deleteLabel') : t('preview.diffLabel')}
              />
            )}
          </div>
        </div>

        {(warnings.length > 0 || response.sampleErrors.length > 0) && (
          <div className="flex flex-col gap-1" role="status">
            {warnings.map((warning) => (
              <InlineStatus key={`${warning.kind}:${warning.path}`} tone="warning">
                {t(warning.kind === 'null' ? 'preview.warningNull' : 'preview.warningMissing', {
                  path: warning.path,
                  count: warning.count
                })}
              </InlineStatus>
            ))}
            {response.sampleErrors.length > 0 && (
              <InlineStatus tone="danger">
                {t('preview.errorsSummary', { count: response.sampleErrors.length })}
              </InlineStatus>
            )}
          </div>
        )}
        <p className="text-ui-sm text-fg-muted">{t('preview.concurrent')}</p>
      </div>
    )
  }

  return (
    <section aria-label={t('section.preview')} className="flex min-h-0 flex-col bg-panel">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2">
        <h3 className="text-ui-lg font-semibold">{t('section.preview')}</h3>
        {running && done && (
          <SpinnerIcon className="size-3.5 text-fg-muted" aria-label={t('preview.running')} />
        )}
        <div className="ml-auto flex items-center gap-2">
          <SegmentedControl<BulkSampleOrder>
            ariaLabel={t('preview.sampleLabel')}
            size="sm"
            value={sampleOrder}
            onChange={(order) => {
              setIndex(0)
              onSampleOrderChange(order)
            }}
            options={[
              { value: 'first', label: t('preview.first') },
              { value: 'random', label: t('preview.random') }
            ]}
          />
          <IconButton
            size="sm"
            label={t('preview.refresh')}
            aria-keyshortcuts="Control+Enter"
            onClick={onRefresh}
            disabled={!ready}
          >
            <RefreshIcon />
          </IconButton>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {result && <div className="mb-4">{result}</div>}
        {body}
      </div>
    </section>
  )
}
