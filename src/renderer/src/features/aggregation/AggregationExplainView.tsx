import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InfoIcon } from '@renderer/components/ui/icons'
import { ExplainSummaryView } from '../query/ExplainView'
import { ErrorState, RunningState } from '../query/OperationStates'
import { IndexSuggestion } from '../indexes/IndexSuggestion'
import { shapeFromStages } from '../indexes/suggestion-shapes'
import type { TreeRoot } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import { sameStages } from './state'
import type { AggregationController } from './use-aggregation-controller'

const ROOT_EXPANDED: ReadonlySet<string> = new Set(['0'])

/**
 * Explain of the pipeline: `explain("executionStats")` with the same summary as the query
 * tab (index used, documents examined and returned, time) and the raw output as a tree.
 * Runs automatically when the tab is opened after a run; never for $out / $merge pipelines.
 */
export function AggregationExplainView({
  controller,
  readOnly
}: {
  controller: AggregationController
  /** Index creation is locked (tab lock or read-only access). */
  readOnly: boolean
}): React.JSX.Element {
  const { t: ti } = useTranslation('indexes')
  const { t } = useTranslation('results')
  const { t: ta } = useTranslation('aggregation')
  const { explain: explainState, run } = controller.state
  const shownStages = run.result?.stages ?? null
  const { explain } = controller

  const needsAutoRun =
    shownStages !== null &&
    explainState.status !== 'running' &&
    !sameStages(explainState.stages, shownStages)
  useEffect(() => {
    if (needsAutoRun) explain()
  }, [needsAutoRun, explain])

  const roots = useMemo<TreeRoot[]>(
    () =>
      explainState.result
        ? [{ label: ta('explain.rawLabel'), value: explainState.result.raw, type: 'document' }]
        : [],
    [explainState.result, ta]
  )

  if (explainState.status === 'running') {
    return <RunningState title={t('explain.running')} onStop={controller.stopExplain} />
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
        title={ta('explain.idleTitle')}
        message={controller.writes ? ta('explain.writeMessage') : ta('explain.idleMessage')}
      >
        <Button
          variant="primary"
          onClick={explain}
          disabled={!controller.validation.valid || controller.writes}
        >
          {t('explain.run')}
        </Button>
      </EmptyState>
    )
  }

  const stale = shownStages !== null && !sameStages(explainState.stages, shownStages)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-3">
        <div className="flex min-w-0 flex-col gap-3">
          <ExplainSummaryView summary={explainState.result.summary} />
          {explainState.result.summary.isCollectionScan && (
            <IndexSuggestion
              target={controller.target}
              shape={shapeFromStages(explainState.stages)}
              locked={readOnly}
              lockedReason={ti('toolbar.createLocked')}
            />
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button size="sm" onClick={explain}>
            {t('explain.rerun')}
          </Button>
          {stale && <span className="text-ui-sm text-warning">{ta('explain.stale')}</span>}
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
