import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { parseShellField } from '@shared/query/parse-shell'
import type { SchemaAnalysis, SchemaAnalysisProgress } from '@shared/types/schema-analysis'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { DatabaseIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useFormat } from '@renderer/lib/i18n'
import { downloadText } from '../../charts/export'
import { openInNewTab } from '../../history/reopen'
import type { SchemaTab } from '../../tabs/types'
import { SectionError } from '../stats/SectionError'
import { StatsErrorState } from '../stats/StatsErrorState'
import { FieldDetail } from './FieldDetail'
import { FieldTree } from './FieldTree'
import {
  analysisFileName,
  analysisJson,
  buildFieldTree,
  parseSampleSize,
  visibleRows
} from './schema-model'
import { SchemaToolbar } from './SchemaToolbar'
import { startAnalysis, stopAnalysis, updateSchemaTab, useSchemaTab } from './schema-store'

function ProgressLine({
  progress
}: {
  progress: SchemaAnalysisProgress | null
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const value = progress ? Math.min(1, progress.sampled / Math.max(1, progress.sampleSize)) : 0
  return (
    <div className="flex items-center gap-3" role="status">
      <InlineStatus tone="busy">
        {progress && progress.sampled > 0
          ? t('schema.progress', { sampled: progress.sampled, sampleSize: progress.sampleSize })
          : t('schema.starting')}
      </InlineStatus>
      <progress
        aria-label={t('schema.progressLabel')}
        max={1}
        value={value}
        className="h-1.5 w-40 overflow-hidden rounded-full accent-accent"
      />
    </div>
  )
}

function SummaryLine({ analysis }: { analysis: SchemaAnalysis }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatNumber } = useFormat()
  const duration = formatNumber(analysis.durationMs / 1000, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 1
  })
  const values = { sampled: analysis.sampled, duration, fields: analysis.fields.length }
  return (
    <p className="text-ui-sm text-fg-muted" role="status">
      {analysis.filter ? t('schema.summaryFiltered', values) : t('schema.summary', values)}
    </p>
  )
}

/**
 * Schema analysis of a collection (features/schema-analysis.md): the user picks a sample size
 * and an optional filter and presses Analyze; the fields appear as a tree with presence and
 * types, the selected field's details on the side. Nothing runs on its own.
 */
export function SchemaTabView({ tab }: { tab: SchemaTab }): React.JSX.Element {
  const { t } = useTranslation(['insights', 'errors'])
  const state = useSchemaTab(tab.id)
  const { connectionId, database, collection } = tab
  const ref = useMemo(
    () => ({ connectionId, database, collection }),
    [connectionId, database, collection]
  )
  const { analysis, run } = state
  const running = run.state === 'running'

  const parsed = useMemo(() => parseShellField(state.filter, 'filter'), [state.filter])
  const filterError = parsed.ok ? null : t(parsed.error.code)
  const sampleSizeValid = parseSampleSize(state.sampleSize) !== null

  const tree = useMemo(() => buildFieldTree(analysis?.fields ?? []), [analysis])
  const rows = useMemo(() => visibleRows(tree, state.expanded), [tree, state.expanded])
  const selected = analysis?.fields.find((f) => f.path === state.selectedPath) ?? null

  const analyze = (): void => void startAnalysis(tab.id, ref)
  const update = (patch: Partial<typeof state>): void =>
    updateSchemaTab(tab.id, (s) => ({ ...s, ...patch }))
  const toggle = (path: string, expand: boolean): void =>
    updateSchemaTab(tab.id, (s) => {
      const expanded = { ...s.expanded }
      if (expand) expanded[path] = true
      else delete expanded[path]
      return { ...s, expanded }
    })
  const filterOn = (filter: string): void =>
    void openInNewTab(ref, { filter, projection: '', sort: '', skip: 0, limit: 0 })
  const exportJson = (): void => {
    if (analysis)
      downloadText(analysisJson(analysis), analysisFileName(analysis), 'application/json')
  }

  let body: React.ReactNode
  if (!analysis) {
    if (running) {
      body = (
        <EmptyState
          icon={<SpinnerIcon />}
          tone="accent"
          title={t('schema.running.title', { collection })}
          message={<ProgressLine progress={run.progress} />}
        >
          <Button variant="danger-outline" onClick={() => stopAnalysis(tab.id)}>
            {t('schema.stop')}
          </Button>
        </EmptyState>
      )
    } else if (run.state === 'error') {
      body = (
        <StatsErrorState
          connectionId={connectionId}
          error={run.error}
          title={t('schema.errorTitle')}
          onRetry={analyze}
        />
      )
    } else {
      body = (
        <EmptyState
          icon={<DatabaseIcon />}
          title={t('schema.idle.title', { collection })}
          message={
            run.state === 'stopped'
              ? `${t('schema.stopped')} ${t('schema.idle.message')}`
              : t('schema.idle.message')
          }
        >
          <Button
            variant="primary"
            onClick={analyze}
            disabled={!sampleSizeValid || filterError !== null}
          >
            {t('schema.analyze')}
          </Button>
        </EmptyState>
      )
    }
  } else if (analysis.sampled === 0) {
    body = (
      <EmptyState
        icon={<DatabaseIcon />}
        title={t('schema.empty.title')}
        message={t('schema.empty.message')}
      />
    )
  } else {
    body = (
      <div className="@container flex min-h-0 flex-1">
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] gap-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] @3xl:grid-rows-1">
          <FieldTree
            rows={rows}
            sampled={analysis.sampled}
            selectedPath={state.selectedPath}
            onSelect={(selectedPath) => update({ selectedPath })}
            onToggle={toggle}
          />
          <aside className="min-h-0 overflow-auto rounded-panel border border-border bg-surface p-3">
            {selected ? (
              <FieldDetail field={selected} sampled={analysis.sampled} onFilter={filterOn} />
            ) : (
              <p className="text-fg-muted">{t('schema.detail.none')}</p>
            )}
          </aside>
        </div>
      </div>
    )
  }

  return (
    <div
      role="region"
      aria-label={t('schema.tabLabel', { collection })}
      className="flex h-full min-h-0 flex-col gap-2 px-4 pt-2 pb-4"
    >
      <SchemaToolbar
        sampleSize={state.sampleSize}
        sampleSizeValid={sampleSizeValid}
        filter={state.filter}
        filterError={filterError}
        running={running}
        hasResult={analysis !== null}
        onSampleSizeChange={(sampleSize) => update({ sampleSize })}
        onFilterChange={(filter) => update({ filter })}
        onAnalyze={analyze}
        onStop={() => stopAnalysis(tab.id)}
        onExport={exportJson}
      />
      {analysis && (
        <div className="flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1">
          {running ? <ProgressLine progress={run.progress} /> : <SummaryLine analysis={analysis} />}
          {run.state === 'stopped' && (
            <InlineStatus tone="neutral">{t('schema.stopped')}</InlineStatus>
          )}
          {analysis.truncated && (
            <InlineStatus tone="warning">
              {t('schema.truncated', { count: analysis.fields.length })}
            </InlineStatus>
          )}
        </div>
      )}
      {analysis && run.state === 'error' && (
        <SectionError error={run.error} what={t('schema.errorTitle')} />
      )}
      {body}
    </div>
  )
}
