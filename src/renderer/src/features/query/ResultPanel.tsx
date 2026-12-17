import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import type { QueryTab } from '../tabs/types'
import { AutoRefreshStatus } from '../auto-refresh/AutoRefreshStatus'
import { ExportResultButton } from '../import-export/ExportResultButton'
import type { ExportInit } from '../import-export/export-model'
import { QueryChart } from '../charts/QueryChart'
import { ExplainView } from './ExplainView'
import { QueryCodeView } from './QueryCodeView'
import { ResultView } from './ResultView'
import { silentFindRunning, type ResultTab } from './state'
import type { QueryController } from './use-query-controller'

const TAB_TRIGGER =
  'inline-flex h-control-sm items-center rounded-control px-3 text-fg-muted hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg'

function isResultTab(value: string): value is ResultTab {
  return value === 'result' || value === 'chart' || value === 'code' || value === 'explain'
}

interface ResultPanelProps {
  controller: QueryController
  tab: QueryTab
  connection: SavedConnection | undefined
  /** Locked by the tab's lock or by read-only access. */
  readOnly: boolean
}

/** Result / Query code / Explain, with "Took N ms" (§4, mockups 01 and 02). */
export function ResultPanel({
  controller,
  tab,
  connection,
  readOnly
}: ResultPanelProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const { state, update } = controller
  // An auto-refresh run keeps the shown result on screen.
  const running = state.find.status === 'running' && !silentFindRunning(state)
  // Only for the result on screen: not while a query runs, not after it failed.
  const took = running || state.find.status === 'error' ? undefined : state.find.result?.durationMs
  // Export… (features/import-export.md): the last query run, or the page on screen.
  const shown = running ? null : state.find.result
  const exportInit: ExportInit | null = shown
    ? {
        origin: 'query',
        connectionId: tab.connectionId,
        database: tab.database,
        collection: tab.collection,
        query: shown.query,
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
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border bg-surface"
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
        <ResultView controller={controller} tab={tab} connection={connection} readOnly={readOnly} />
      </Tabs.Content>
      <Tabs.Content value="chart" className="min-h-0 flex-1 focus-visible:outline-none">
        <QueryChart tabId={tab.id} controller={controller} />
      </Tabs.Content>
      <Tabs.Content value="code" className="min-h-0 flex-1 focus-visible:outline-none">
        <QueryCodeView target={controller.target} fields={state.fields} />
      </Tabs.Content>
      <Tabs.Content value="explain" className="min-h-0 flex-1 focus-visible:outline-none">
        <ExplainView controller={controller} readOnly={readOnly} />
      </Tabs.Content>
    </Tabs.Root>
  )
}
