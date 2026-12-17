import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { InfoIcon } from '@renderer/components/ui/icons'
import { ExplainResultBody } from '../explain/ExplainResultBody'
import { IndexSuggestion } from '../indexes/IndexSuggestion'
import { shapeFromQueryText } from '../indexes/suggestion-shapes'
import { ErrorState, RunningState } from './OperationStates'
import { sameQuery } from './state'
import type { QueryController } from './use-query-controller'

/**
 * The "Explain" tab: runs `explain("executionStats")` on demand, and automatically when the
 * tab is opened after a run; shows a summary, then the visual plan or the raw output as a
 * tree (§4, features/visual-explain.md).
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
      stale={stale ? t('explain.stale') : null}
      suggestion={
        explainState.result.summary.isCollectionScan && (
          <IndexSuggestion
            target={controller.target}
            shape={shapeFromQueryText(explainState.query)}
            locked={readOnly}
            lockedReason={ti('toolbar.createLocked')}
          />
        )
      }
    />
  )
}
