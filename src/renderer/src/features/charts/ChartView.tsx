import { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChartSource } from '@shared/types/charts'
import type { ReadPreferenceMode } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, InfoIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { ErrorState, RunningState } from '../query/OperationStates'
import type { ChartCanvasHandle } from './ChartCanvas'
import { ChartSettingsPanel } from './ChartSettingsPanel'
import { ChartTable } from './ChartTable'
import { ChartToolbar, type ExportKind } from './ChartToolbar'
import { buildChartTable, tableToCsv } from './chart-table'
import { DocumentDialog } from './DocumentDialog'
import { downloadDataUrl, downloadText, exportFileName, singleValueSvg, svgToPng } from './export'
import { isEmptyShape, missingField, shapeChart } from './shape'
import type { ChartSettings } from './settings'
import { SingleValue } from './SingleValue'
import { useChartTheme } from './theme'
import { useChartData } from './use-chart-data'
import { useChartFormat } from './use-chart-format'

const ChartCanvas = lazy(() => import('./ChartCanvas'))

export interface ChartViewProps {
  tabId: string
  target: CollectionRef
  /** What to chart; null with `blocked` saying why. */
  source: ChartSource | null
  blocked?: 'write' | 'idle'
  sourceKey: string
  settings: ChartSettings
  onSettingsChange: (settings: ChartSettings) => void
  readPreference?: ReadPreferenceMode
  maxTimeMS?: number
  /**
   * Changes when the chart must be read again silently, keeping settings and zoom (wired to
   * auto-refresh, features/auto-refresh.md).
   */
  refreshSignal?: number
  /** The tab's Auto-refresh control, shown in the bar. */
  autoRefresh?: React.ReactNode
}

/**
 * The Chart view of query and aggregation tabs (features/query-charts.md): settings on the
 * left, the bar (Refresh, documents plotted, Table, Export) and the chart on the right.
 */
export function ChartView(props: ChartViewProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const { target, source, blocked, onSettingsChange } = props
  const data = useChartData(props)
  const { runtime, fields, settings } = data
  const theme = useChartTheme()
  const { format, labels, formatNumber, formatTime } = useChartFormat(settings)
  const canvas = useRef<ChartCanvasHandle>(null)
  const [zoomed, setZoomed] = useState(false)
  const [showTable, setShowTable] = useState(false)
  const [openDocument, setOpenDocument] = useState<number | null>(null)

  const documents = runtime.sourceKey === props.sourceKey ? runtime.data?.documents : undefined
  const missing = missingField(settings)
  const shape = useMemo(
    () => (documents && missing === null ? shapeChart(documents, settings) : null),
    [documents, missing, settings]
  )
  const table = useMemo(() => (shape ? buildChartTable(shape, labels) : null), [shape, labels])
  const change = useCallback((next: ChartSettings) => onSettingsChange(next), [onSettingsChange])

  const running = runtime.status === 'running'
  const refreshing = running && runtime.silent

  const exportChart = async (kind: ExportKind): Promise<void> => {
    if (!shape || !table) return
    const name = (extension: string): string =>
      exportFileName(target.collection, settings.type, extension)
    if (kind === 'csv') {
      downloadText(tableToCsv(table), name('csv'), 'text/csv')
      return
    }
    let svg: string
    if (shape.kind === 'single') {
      const value = shape.value === null ? '–' : (shape.exact ?? formatNumber(shape.value))
      svg = singleValueSvg(value, labels.valueName, theme)
    } else {
      if (kind === 'png') {
        const png = canvas.current?.toPng()
        if (png) downloadDataUrl(png, name('png'))
        return
      }
      svg = canvas.current?.toSvg() ?? ''
    }
    if (!svg) return
    if (kind === 'svg') downloadText(svg, name('svg'), 'image/svg+xml')
    else downloadDataUrl(await svgToPng(svg), name('png'))
  }

  const body = ((): React.ReactNode => {
    if (blocked === 'write') {
      return (
        <EmptyState
          icon={<InfoIcon />}
          title={t('states.writeTitle')}
          message={t('states.writeMessage')}
        />
      )
    }
    if (!source) {
      return (
        <EmptyState
          icon={<InfoIcon />}
          title={t('states.idleTitle')}
          message={t('states.idleMessage')}
        />
      )
    }
    if (running && !refreshing) {
      return (
        <RunningState
          title={t('states.reading')}
          onStop={data.stop}
          startedAt={runtime.startedAt}
        />
      )
    }
    if (runtime.status === 'error' && runtime.error) {
      return (
        <ErrorState
          error={runtime.error}
          connectionId={target.connectionId}
          onRetry={() => data.refresh()}
        />
      )
    }
    if (runtime.status === 'cancelled' && !documents) {
      return (
        <EmptyState
          icon={<InfoIcon />}
          title={t('states.stoppedTitle')}
          message={t('states.stoppedMessage')}
        />
      )
    }
    if (!documents) {
      return (
        <div role="status" className="h-full">
          <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('states.reading')} />
        </div>
      )
    }
    if (documents.length === 0) {
      return (
        <EmptyState
          icon={<InfoIcon />}
          title={t('states.noDocumentsTitle')}
          message={t('states.noDocumentsMessage')}
        />
      )
    }
    if (missing !== null) {
      return (
        <EmptyState
          icon={<AlertIcon />}
          tone="warning"
          title={t(`missing.${missing}.title`)}
          message={t(`missing.${missing}.message`)}
        />
      )
    }
    if (!shape || isEmptyShape(shape)) {
      return (
        <EmptyState
          icon={<InfoIcon />}
          title={t('states.nothingTitle')}
          message={t('states.nothingMessage')}
        />
      )
    }
    if (showTable && table) {
      return <ChartTable table={table} formatNumber={formatNumber} formatTime={formatTime} />
    }
    if (shape.kind === 'single') {
      return <SingleValue shape={shape} settings={settings.single} formatNumber={formatNumber} />
    }
    return (
      <Suspense
        fallback={
          <div role="status" className="h-full">
            <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('states.loadingChart')} />
          </div>
        }
      >
        <div className="h-full p-3">
          <ChartCanvas
            ref={canvas}
            shape={shape}
            settings={settings}
            theme={theme}
            format={format}
            label={t('chart.label', { type: t(`types.${settings.type}`) })}
            onZoomChange={setZoomed}
            onOpenDocument={(index) => setOpenDocument(index)}
          />
        </div>
      </Suspense>
    )
  })()

  const drawn = shape !== null && !isEmptyShape(shape) && missing === null
  const openDoc = openDocument !== null ? documents?.[openDocument] : undefined
  return (
    <div className="flex h-full min-h-0">
      {settings.settingsOpen && (
        <ChartSettingsPanel
          settings={settings}
          onChange={change}
          fields={fields}
          total={documents?.length ?? 0}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <ChartToolbar
          settingsOpen={settings.settingsOpen}
          onToggleSettings={() => change({ ...settings, settingsOpen: !settings.settingsOpen })}
          canRefresh={source !== null && !running}
          onRefresh={() => data.refresh()}
          autoRefresh={props.autoRefresh}
          counts={
            shape
              ? {
                  plotted: shape.plotted,
                  skipped: shape.skipped,
                  sampled: 'sampled' in shape && shape.sampled
                }
              : null
          }
          refreshing={refreshing}
          onStop={data.stop}
          zoomed={zoomed && !showTable}
          onResetZoom={() => canvas.current?.resetZoom()}
          showTable={showTable}
          onToggleTable={() => setShowTable((value) => !value)}
          canExport={drawn}
          canExportImage={drawn && !showTable}
          onExport={(kind) => void exportChart(kind)}
        />
        <div className="min-h-0 flex-1">{body}</div>
      </div>
      {openDoc !== undefined && (
        <DocumentDialog
          target={target}
          document={openDoc}
          fetchById={source?.kind === 'find'}
          onClose={() => setOpenDocument(null)}
        />
      )}
    </div>
  )
}
