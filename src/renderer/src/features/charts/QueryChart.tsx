import { useCallback } from 'react'
import type { ChartSource } from '@shared/types/charts'
import { AutoRefreshButton } from '../auto-refresh/AutoRefreshButton'
import type { QueryController } from '../query/use-query-controller'
import { parseTimeoutField } from '../query/state'
import type { ChartSettings } from './settings'
import { ChartView } from './ChartView'

/** The Chart view of a query tab: the documents of the last query run. */
export function QueryChart({
  tabId,
  controller
}: {
  tabId: string
  controller: QueryController
}): React.JSX.Element {
  const { state, update, target } = controller
  const query = state.find.request?.query ?? null
  const source: ChartSource | null = query ? { kind: 'find', query } : null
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
      {...(source ? {} : { blocked: 'idle' as const })}
      sourceKey={JSON.stringify([target, query])}
      settings={state.chart}
      onSettingsChange={onSettingsChange}
      {...(state.readPreference ? { readPreference: state.readPreference } : {})}
      {...(typeof timeout === 'number' ? { maxTimeMS: timeout } : {})}
      refreshSignal={controller.refreshSignal}
      autoRefresh={<AutoRefreshButton control={controller.autoRefresh} />}
    />
  )
}
