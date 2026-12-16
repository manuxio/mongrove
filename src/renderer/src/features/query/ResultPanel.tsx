import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import type { QueryTab } from '../tabs/types'
import { ExplainView } from './ExplainView'
import { QueryCodeView } from './QueryCodeView'
import { ResultView } from './ResultView'
import type { ResultTab } from './state'
import type { QueryController } from './use-query-controller'

const TAB_TRIGGER =
  'inline-flex h-control-sm items-center rounded-control px-3 text-fg-muted hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg'

function isResultTab(value: string): value is ResultTab {
  return value === 'result' || value === 'code' || value === 'explain'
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
  // Only for the result on screen: not while a query runs, not after it failed.
  const took =
    state.find.status === 'running' || state.find.status === 'error'
      ? undefined
      : state.find.result?.durationMs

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
          <Tabs.Trigger value="code" className={TAB_TRIGGER}>
            {t('tabs.queryCode')}
          </Tabs.Trigger>
          <Tabs.Trigger value="explain" className={TAB_TRIGGER}>
            {t('tabs.explain')}
          </Tabs.Trigger>
        </Tabs.List>
        {took !== undefined && (
          <span className="ml-auto text-ui-sm text-fg-muted">{t('took', { ms: took })}</span>
        )}
      </div>
      <Tabs.Content value="result" className="min-h-0 flex-1 focus-visible:outline-none">
        <ResultView controller={controller} tab={tab} connection={connection} readOnly={readOnly} />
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
