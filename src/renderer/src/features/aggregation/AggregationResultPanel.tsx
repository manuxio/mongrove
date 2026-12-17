import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { TabLock } from '../documents/useTabLock'
import { AutoRefreshStatus } from '../auto-refresh/AutoRefreshStatus'
import { ExportResultButton } from '../import-export/ExportResultButton'
import type { ExportInit } from '../import-export/export-model'
import { AggregationChart } from '../charts/AggregationChart'
import { AggregationCodeView } from './AggregationCodeView'
import { AggregationExplainView } from './AggregationExplainView'
import { AggregationResultView } from './AggregationResultView'
import { silentRunRunning, type ResultTab } from './state'
import type { AggregationController } from './use-aggregation-controller'

const TAB_TRIGGER =
  'inline-flex h-control-sm items-center rounded-control px-3 text-fg-muted hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg'

function isResultTab(value: string): value is ResultTab {
  return value === 'result' || value === 'chart' || value === 'code' || value === 'explain'
}

/** Overall result of the pipeline: Result / Query code / Explain, with "Took N ms". */
export function AggregationResultPanel({
  controller,
  lock
}: {
  controller: AggregationController
  lock: TabLock
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { state, update } = controller
  // An auto-refresh run keeps the shown result on screen.
  const running = state.run.status === 'running' && !silentRunRunning(state)
  const took =
    running || state.run.status === 'error'
      ? undefined
      : (state.run.result?.durationMs ?? state.run.written?.durationMs)
  // Export… (features/import-export.md): the pipeline of the result shown, or its page.
  const shown = running ? null : state.run.result
  const exportInit: ExportInit | null = shown
    ? {
        origin: 'aggregation',
        ...controller.target,
        stages: shown.stages,
        options: state.options,
        page: shown.documents,
        ...(state.readPreference ? { readPreference: state.readPreference } : {})
      }
    : null

  return (
    <Tabs.Root
      value={state.resultTab}
      onValueChange={(value) => {
        if (isResultTab(value)) update((s) => ({ ...s, resultTab: value }))
      }}
      className="flex min-h-48 flex-[2] flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border px-2 py-1">
        <Tabs.List aria-label={t('tabs.label')} className="flex items-center gap-1">
          <Tabs.Trigger value="result" className={TAB_TRIGGER}>
            {t('tabs.result')}
          </Tabs.Trigger>
          <Tabs.Trigger value="chart" className={TAB_TRIGGER}>
            {t('charts:tab')}
          </Tabs.Trigger>
          <Tabs.Trigger value="code" className={TAB_TRIGGER}>
            {t('tabs.queryCode')}
          </Tabs.Trigger>
          <Tabs.Trigger value="explain" className={TAB_TRIGGER}>
            {t('tabs.explain')}
          </Tabs.Trigger>
        </Tabs.List>
        <span className="ml-auto flex items-center gap-3">
          <AutoRefreshStatus control={controller.autoRefresh} />
          {took !== undefined && (
            <span className="text-ui-sm text-fg-muted">{t('took', { ms: took })}</span>
          )}
          <ExportResultButton init={exportInit} />
        </span>
      </div>
      <Tabs.Content value="result" className="min-h-0 flex-1 focus-visible:outline-none">
        <AggregationResultView controller={controller} lock={lock} />
      </Tabs.Content>
      <Tabs.Content value="chart" className="min-h-0 flex-1 focus-visible:outline-none">
        <AggregationChart controller={controller} />
      </Tabs.Content>
      <Tabs.Content value="code" className="min-h-0 flex-1 focus-visible:outline-none">
        <AggregationCodeView controller={controller} />
      </Tabs.Content>
      <Tabs.Content value="explain" className="min-h-0 flex-1 focus-visible:outline-none">
        <AggregationExplainView controller={controller} readOnly={lock.readOnly} />
      </Tabs.Content>
    </Tabs.Root>
  )
}
