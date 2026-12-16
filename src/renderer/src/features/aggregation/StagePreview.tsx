import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { parsePipeline } from '@shared/aggregation/pipeline'
import { formatShellValue } from '@shared/query/shell-format'
import { PREVIEW_SIZES } from '@shared/types/aggregation'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { IconButton } from '@renderer/components/ui/IconButton'
import { InfoIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { NativeSelect } from '@renderer/components/ui/Select'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useOperationErrorText } from '../query/use-query-controller'
import { RefreshIcon, SearchIcon, SpinnerIcon } from '../results/icons'
import { runPreview, stopOperations } from './actions'
import { previewKey, previewPlan, type PreviewSide } from './state'
import type { AggregationController } from './use-aggregation-controller'

/** Typing pauses this long before the preview runs again. */
const PREVIEW_DELAY_MS = 600

/**
 * Per-stage preview (mockup 03): the first N documents entering the selected stage (the
 * enabled stages before it) or leaving it (up to it). Runs by itself, after a pause in
 * typing, with a `$limit`; `$out` / `$merge` are never run here.
 */
export function StagePreview({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { t } = useTranslation('aggregation')
  const { state, update, target } = controller
  const { preview } = state
  const errorText = useOperationErrorText()
  const { tabId } = controller

  const plan = state.selectedStageId
    ? previewPlan(state.stages, state.selectedStageId, state.previewSide)
    : null
  const runnable = plan?.kind === 'run' ? plan.stages : null
  const valid =
    runnable !== null && parsePipeline(runnable).ok && controller.validation.optionsValid
  const key = runnable
    ? previewKey(runnable, state.previewSize, {
        readPreference: state.readPreference,
        timeoutMs: state.timeoutMs,
        options: state.options
      })
    : null
  const current = key !== null && preview.key === key

  // Runs the preview when what it shows changed (debounced).
  const needsRun = valid && key !== null && !current
  useEffect(() => {
    if (!needsRun || runnable === null || key === null) return
    const timer = window.setTimeout(() => {
      void runPreview(tabId, target, runnable, state.previewSize, key)
    }, PREVIEW_DELAY_MS)
    return () => window.clearTimeout(timer)
    // `runnable` is derived from `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsRun, key, tabId, target, state.previewSize])

  const refresh = (): void => {
    if (runnable && key) void runPreview(tabId, target, runnable, state.previewSize, key)
  }

  const formatted = useMemo(
    () =>
      current && preview.documents ? preview.documents.map((doc) => formatShellValue(doc, 2)) : [],
    [current, preview.documents]
  )

  let body: React.ReactNode
  if (!plan) {
    body = <EmptyState icon={<InfoIcon />} title={t('preview.noStage')} />
  } else if (plan.kind === 'skipped') {
    body = (
      <EmptyState
        icon={<InfoIcon />}
        title={plan.reason === 'write' ? t('preview.writeTitle') : t('preview.disabledTitle')}
        message={plan.reason === 'write' ? t('preview.writeMessage') : t('preview.disabledMessage')}
      />
    )
  } else if (!valid) {
    body = (
      <EmptyState
        icon={<InfoIcon />}
        title={t('preview.invalidTitle')}
        message={t('preview.invalidMessage')}
      />
    )
  } else if (!current || preview.status === 'running') {
    body =
      preview.status === 'running' ? (
        <div role="status" className="h-full">
          <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('preview.running')}>
            <Button
              variant="danger-outline"
              size="sm"
              onClick={() => stopOperations(tabId, 'preview')}
            >
              {t('preview.stop')}
            </Button>
          </EmptyState>
        </div>
      ) : (
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('preview.waiting')} />
      )
  } else if (preview.status === 'error' && preview.error) {
    const text = errorText(preview.error)
    body = (
      <div role="alert" className="flex flex-col gap-2 p-1">
        <InlineStatus tone="danger">{text.title}</InlineStatus>
        {text.detail && <CodeBlock>{text.detail}</CodeBlock>}
      </div>
    )
  } else if (preview.status === 'cancelled') {
    body = (
      <EmptyState icon={<InfoIcon />} title={t('preview.stopped')}>
        <Button size="sm" onClick={refresh}>
          {t('preview.refresh')}
        </Button>
      </EmptyState>
    )
  } else if (formatted.length === 0) {
    body = <EmptyState icon={<SearchIcon />} title={t('preview.empty')} />
  } else {
    body = (
      <ul aria-label={t('preview.documents')} className="flex flex-col gap-2">
        {formatted.map((text, index) => (
          <li key={index}>
            <CodeBlock language="shell">{text}</CodeBlock>
          </li>
        ))}
      </ul>
    )
  }

  const shownCount = current && preview.documents ? preview.documents.length : null

  return (
    <section
      aria-label={t('preview.label')}
      className="flex min-h-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <SegmentedControl<PreviewSide>
          size="sm"
          ariaLabel={t('preview.side')}
          value={state.previewSide}
          onChange={(previewSide) => update((s) => ({ ...s, previewSide }))}
          options={[
            { value: 'input', label: t('preview.input') },
            { value: 'output', label: t('preview.output') }
          ]}
        />
        {shownCount !== null && (
          <span className="text-ui-sm text-fg-muted">
            {t('preview.first', { count: shownCount })}
          </span>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2" aria-busy={preview.status === 'running'}>
        {body}
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5">
        <span className="text-ui-sm text-fg-muted" id={`${tabId}-preview-size`}>
          {t('preview.size')}
        </span>
        <span className="flex items-center gap-1">
          <IconButton
            size="sm"
            label={t('preview.refresh')}
            onClick={refresh}
            disabled={!valid || preview.status === 'running'}
          >
            <RefreshIcon />
          </IconButton>
          <NativeSelect
            ariaLabelledBy={`${tabId}-preview-size`}
            value={String(state.previewSize)}
            onChange={(value) => update((s) => ({ ...s, previewSize: Number(value) }))}
            options={PREVIEW_SIZES.map((size) => ({
              value: String(size),
              label: t('preview.sizeOption', { count: size })
            }))}
            className="w-28"
          />
        </span>
      </footer>
    </section>
  )
}
