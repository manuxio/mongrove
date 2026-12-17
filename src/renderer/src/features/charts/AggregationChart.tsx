import { useCallback } from 'react'
import type { ChartSource } from '@shared/types/charts'
import { AutoRefreshButton } from '../auto-refresh/AutoRefreshButton'
import type { AggregationController } from '../aggregation/use-aggregation-controller'
import { endsWithWrite } from '../aggregation/state'
import { parseTimeoutField } from '../query/state'
import type { ChartSettings } from './settings'
import { ChartView } from './ChartView'

/** The Chart view of an aggregation tab: the documents of the last pipeline run. */
export function AggregationChart({
  controller
}: {
  controller: AggregationController
}): React.JSX.Element {
  const { state, update, target, tabId } = controller
  const stages = state.run.request?.stages ?? null
  const writes = stages !== null && endsWithWrite(stages)
  const source: ChartSource | null =
    stages && !writes ? { kind: 'aggregate', stages, options: state.options } : null
  const timeout = parseTimeoutField(state.timeoutMs)
  const onSettingsChange = useCallback(
    (chart: ChartSettings) => update((s) => (s.chart === chart ? s : { ...s, chart })),
    [update]
  )
  return (
    <ChartView
      tabId={tabId}
      target={target}
      source={source}
      {...(source ? {} : { blocked: writes ? ('write' as const) : ('idle' as const) })}
      sourceKey={JSON.stringify([target, stages, state.options])}
      settings={state.chart}
      onSettingsChange={onSettingsChange}
      {...(state.readPreference ? { readPreference: state.readPreference } : {})}
      {...(typeof timeout === 'number' ? { maxTimeMS: timeout } : {})}
      refreshSignal={controller.refreshSignal}
      autoRefresh={<AutoRefreshButton control={controller.autoRefresh} />}
    />
  )
}
