import { Tabs } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { ExportResultButton } from '../import-export/ExportResultButton'
import { useTabsStore } from '../tabs/store'
import { ShellConsole } from './ShellConsole'
import { ShellResultView } from './ShellResultView'
import { CONSOLE_OUTPUT, type ShellResult, type ShellViewMode } from './state'
import { updateShellTab } from './store'
import type { ShellController } from './use-shell-controller'

const TAB_TRIGGER =
  'inline-flex h-control-sm items-center rounded-control px-3 text-fg-muted hover:text-fg data-[state=active]:bg-hover data-[state=active]:font-medium data-[state=active]:text-fg'

/**
 * Output panel (mockup 07): the Console tab and one "Result N · operation" tab per document
 * or cursor result, with the document count, duration, More and Tree / Table / JSON.
 */
export function ShellOutputPanel({
  controller,
  height
}: {
  controller: ShellController
  height: number
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  const { state, tabId } = controller
  const active = state.results.find((r) => r.id === state.activeOutput) ?? null
  const value = active ? active.id : CONSOLE_OUTPUT

  return (
    <Tabs.Root
      value={value}
      onValueChange={(next) => updateShellTab(tabId, (s) => ({ ...s, activeOutput: next }))}
      style={{ height }}
      className="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-panel border border-border bg-surface"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border px-2 py-1">
        <Tabs.List aria-label={t('output.label')} className="flex items-center gap-1">
          <Tabs.Trigger value={CONSOLE_OUTPUT} className={TAB_TRIGGER}>
            {t('output.console')}
          </Tabs.Trigger>
          {state.results.map((result) => (
            <Tabs.Trigger key={result.id} value={result.id} className={TAB_TRIGGER}>
              {result.operation
                ? t('output.result', { number: result.number, operation: result.operation })
                : t('output.resultPlain', { number: result.number })}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {active && <ResultHeader controller={controller} result={active} />}
      </div>
      <Tabs.Content value={CONSOLE_OUTPUT} className="min-h-0 flex-1 focus-visible:outline-none">
        <ShellConsole
          entries={state.console}
          droppedLines={state.droppedLines}
          session={state.session}
        />
      </Tabs.Content>
      {state.results.map((result) => (
        <Tabs.Content
          key={result.id}
          value={result.id}
          className="min-h-0 flex-1 focus-visible:outline-none"
        >
          <ShellResultView result={result} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  )
}

/** Count, range and duration of the shown batch, More (next batch) and the view. */
function ResultHeader({
  controller,
  result
}: {
  controller: ShellController
  result: ShellResult
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  const { t: tr } = useTranslation('results')
  const count = result.documents.length
  const tab = useTabsStore((s) => s.tabs.find((candidate) => candidate.id === controller.tabId))
  const setViewMode = (viewMode: ShellViewMode): void =>
    updateShellTab(controller.tabId, (s) => ({
      ...s,
      viewMode,
      results: s.results.map((r) => (r.id === result.id ? { ...r, viewMode } : r))
    }))

  return (
    <div className="ml-auto flex flex-wrap items-center gap-3">
      <span className="text-ui-sm text-fg-muted" aria-live="polite">
        {result.firstIndex > 0 && count > 0
          ? t('result.range', {
              from: result.firstIndex + 1,
              to: result.firstIndex + count,
              ms: result.durationMs
            })
          : t('result.summary', { count, ms: result.durationMs })}
      </span>
      {result.hasMore && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => controller.more(result.id)}
          disabled={!result.canFetchMore || !controller.runnable}
          title={result.canFetchMore ? t('result.moreTooltip') : t('result.moreUnavailable')}
        >
          {t('result.more')}
        </Button>
      )}
      <ExportResultButton
        init={
          tab && result.documents.length > 0
            ? {
                origin: 'shell',
                connectionId: tab.connectionId,
                database: tab.database,
                documents: result.documents
              }
            : null
        }
      />
      <SegmentedControl<ShellViewMode>
        ariaLabel={tr('toolbar.viewLabel')}
        value={result.viewMode}
        onChange={setViewMode}
        options={[
          { value: 'tree', label: tr('toolbar.tree') },
          { value: 'table', label: tr('toolbar.table') },
          { value: 'json', label: t('result.json') }
        ]}
      />
    </div>
  )
}
