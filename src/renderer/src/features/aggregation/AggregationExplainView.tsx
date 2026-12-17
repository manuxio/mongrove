import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InfoIcon } from '@renderer/components/ui/icons'
import { ExplainResultBody } from '../explain/ExplainResultBody'
import { ErrorState, RunningState } from '../query/OperationStates'
import { IndexSuggestion } from '../indexes/IndexSuggestion'
import { shapeFromStages } from '../indexes/suggestion-shapes'
import { sameStages } from './state'
import type { AggregationController } from './use-aggregation-controller'

/**
 * Explain of the pipeline: `explain("executionStats")` with the same summary as the query
 * tab (index used, documents examined and returned, time), the visual plan and the raw
 * output as a tree.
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
    <ExplainResultBody
      result={explainState.result}
      display={controller.state.explainDisplay}
      onDisplayChange={(patch) => {
        controller.update((state) => ({
          ...state,
          explainDisplay: { ...state.explainDisplay, ...patch }
        }))
        if (patch.allPlans !== undefined) explain()
      }}
      onRerun={explain}
      stale={stale ? ta('explain.stale') : null}
      suggestion={
        explainState.result.summary.isCollectionScan && (
          <IndexSuggestion
            target={controller.target}
            shape={shapeFromStages(explainState.stages)}
            locked={readOnly}
            lockedReason={ti('toolbar.createLocked')}
          />
        )
      }
    />
  )
}
