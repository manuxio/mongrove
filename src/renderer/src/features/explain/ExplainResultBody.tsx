import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExplainPlan } from '@shared/types/explain'
import type { ExplainSummary } from '@shared/types/query'
import { Button } from '@renderer/components/ui/Button'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Switch } from '@renderer/components/ui/Switch'
import type { TreeRoot } from '../results/tree-model'
import { TreeView } from '../results/TreeView'
import type { ExplainDisplay, ExplainViewMode } from './display'
import { ExplainPlanView } from './ExplainPlanView'
import { ExplainSummaryView } from './ExplainSummaryView'

const ROOT_EXPANDED: ReadonlySet<string> = new Set(['0'])

export interface ExplainResultData {
  summary: ExplainSummary
  plan: ExplainPlan
  raw: unknown
}

/**
 * A finished explain, shared by the query and aggregation tabs: summary, index suggestion and
 * "Run again" on top; then the visual plan or the raw output, and the switch asking for
 * trial statistics of rejected plans (allPlansExecution).
 */
export function ExplainResultBody({
  result,
  display,
  onDisplayChange,
  onRerun,
  stale,
  suggestion
}: {
  result: ExplainResultData
  display: ExplainDisplay
  /** `allPlans` changes run explain again. */
  onDisplayChange: (patch: Partial<ExplainDisplay>) => void
  onRerun: () => void
  /** Already translated "changed since this explain ran" message, or null. */
  stale: string | null
  /** Index suggestion, shown under the summary. */
  suggestion?: ReactNode
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const rawLabel = t('explain.rawLabel', { verbosity: result.plan.verbosity })
  const roots = useMemo<TreeRoot[]>(
    () => [{ label: rawLabel, value: result.raw, type: 'document' }],
    [result.raw, rawLabel]
  )
  const views = [
    { value: 'plan', label: t('explain.viewPlan') },
    { value: 'raw', label: t('explain.viewRaw') }
  ] as const satisfies readonly { value: ExplainViewMode; label: string }[]

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-3">
      <div className="flex min-w-0 flex-col gap-3">
        <ExplainSummaryView summary={result.summary} />
        {suggestion}
      </div>
      <div className="flex flex-col items-end gap-1">
        <Button size="sm" onClick={onRerun}>
          {t('explain.rerun')}
        </Button>
        {stale && <span className="text-ui-sm text-warning">{stale}</span>}
      </div>
    </div>
  )
  const toolbar = (
    <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-panel px-3 py-2">
      <SegmentedControl
        size="sm"
        value={display.view}
        onChange={(view) => onDisplayChange({ view })}
        options={views}
        ariaLabel={t('explain.viewLabel')}
      />
      <Switch
        checked={display.allPlans}
        onCheckedChange={(allPlans) => onDisplayChange({ allPlans })}
        label={t('explain.allPlans')}
        description={t('explain.allPlansHint')}
      />
    </div>
  )

  // The plan scrolls with the summary above it (the toolbar stays visible); the raw tree is
  // virtualised and needs a container of its own height.
  if (display.view === 'plan') {
    return (
      <div className="h-full min-h-0 overflow-auto">
        {header}
        {toolbar}
        <ExplainPlanView plan={result.plan} />
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      {toolbar}
      <div className="min-h-0 flex-1">
        <TreeView roots={roots} ariaLabel={t('explain.raw')} initialExpanded={ROOT_EXPANDED} />
      </div>
    </div>
  )
}
