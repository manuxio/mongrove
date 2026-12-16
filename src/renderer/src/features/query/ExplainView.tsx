import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExplainSummary } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InfoIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { AlertIcon } from '../results/icons'
import type { TreeRoot } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import { IndexSuggestion } from '../indexes/IndexSuggestion'
import { shapeFromQueryText } from '../indexes/suggestion-shapes'
import { ErrorState, RunningState } from './OperationStates'
import { sameQuery } from './state'
import type { QueryController } from './use-query-controller'

const ROOT_EXPANDED: ReadonlySet<string> = new Set(['0'])

/**
 * The "Explain" tab: runs `explain("executionStats")` on demand, and automatically when the
 * tab is opened after a run; shows a summary and the raw output as a tree (§4).
 */
export function ExplainView({
  controller,
  readOnly
}: {
  controller: QueryController
  /** Index creation is locked (tab lock or read-only access). */
  readOnly: boolean
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { t: ti } = useTranslation('indexes')
  const { explain: explainState, find } = controller.state
  const shownQuery = find.result?.query ?? null
  const { explain } = controller

  // Opening the tab after a run explains the shown query once.
  const needsAutoRun =
    shownQuery !== null &&
    explainState.status !== 'running' &&
    !sameQuery(explainState.query, shownQuery)
  useEffect(() => {
    if (needsAutoRun) explain()
  }, [needsAutoRun, explain])

  const roots = useMemo<TreeRoot[]>(
    () =>
      explainState.result
        ? [{ label: t('explain.rawLabel'), value: explainState.result.raw, type: 'document' }]
        : [],
    [explainState.result, t]
  )

  if (explainState.status === 'running') {
    return (
      <RunningState
        title={t('explain.running')}
        onStop={controller.stopExplain}
        startedAt={explainState.startedAt}
      />
    )
  }
  if (explainState.status === 'error' && explainState.error) {
    return (
      <ErrorState
        title={t('explain.errorTitle')}
        error={explainState.error}
        connectionId={controller.target.connectionId}
        onRetry={explain}
      >
        <Button onClick={explain}>{t('explain.rerun')}</Button>
      </ErrorState>
    )
  }
  if (!explainState.result) {
    return (
      <EmptyState
        icon={<InfoIcon />}
        title={t('explain.idleTitle')}
        message={t('explain.idleMessage')}
      >
        <Button variant="primary" onClick={explain} disabled={!controller.validation.valid}>
          {t('explain.run')}
        </Button>
      </EmptyState>
    )
  }

  const stale = shownQuery !== null && !sameQuery(explainState.query, shownQuery)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-3">
        <div className="flex min-w-0 flex-col gap-3">
          <ExplainSummaryView summary={explainState.result.summary} />
          {explainState.result.summary.isCollectionScan && (
            <IndexSuggestion
              target={controller.target}
              shape={shapeFromQueryText(explainState.query)}
              locked={readOnly}
              lockedReason={ti('toolbar.createLocked')}
            />
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button size="sm" onClick={explain}>
            {t('explain.rerun')}
          </Button>
          {stale && <span className="text-ui-sm text-warning">{t('explain.stale')}</span>}
        </div>
      </div>
      <div className="px-3 pt-2 text-ui-sm font-semibold tracking-wide text-fg-muted uppercase">
        {t('explain.raw')}
      </div>
      <div className="min-h-0 flex-1">
        <TreeView roots={roots} ariaLabel={t('explain.raw')} initialExpanded={ROOT_EXPANDED} />
      </div>
    </div>
  )
}

export function ExplainSummaryView({ summary }: { summary: ExplainSummary }): React.JSX.Element {
  const { t } = useTranslation('results')
  const { formatNumber } = useFormat()
  const items: { label: string; value: string }[] = [
    { label: t('explain.keysExamined'), value: formatNumber(summary.keysExamined) },
    { label: t('explain.docsExamined'), value: formatNumber(summary.docsExamined) },
    { label: t('explain.returned'), value: formatNumber(summary.docsReturned) },
    { label: t('explain.time'), value: t('explain.timeValue', { ms: summary.executionTimeMs }) }
  ]
  // Stage and index names are MongoDB names: shown as they are.
  const plan = summary.stages.join(' → ')

  return (
    <section aria-label={t('explain.summary')} className="flex min-w-0 flex-col gap-2 select-text">
      {summary.isCollectionScan ? (
        <p className="flex items-center gap-2 text-warning">
          <AlertIcon className="shrink-0" />
          <span>{t('explain.collscan')}</span>
        </p>
      ) : (
        summary.indexName && (
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-fg-muted">{t('explain.indexUsed')}</span>
            <code className="rounded bg-accent-subtle px-1.5 py-0.5 font-mono text-accent-text">
              {summary.indexName}
            </code>
          </p>
        )
      )}
      {plan && (
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-fg-muted">{t('explain.plan')}</span>
          <code className="font-mono text-fg">{plan}</code>
        </p>
      )}
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {items.map((item) => (
          <div key={item.label} className="flex items-baseline gap-2">
            <dt className="text-fg-muted">{item.label}</dt>
            <dd className="font-medium text-fg tabular-nums">{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
