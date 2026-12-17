/**
 * The ECharts drawing of a chart. Loaded lazily (`React.lazy`) with the Chart view, so the
 * library stays out of the main bundle. Imported modularly: line, bar, scatter and heatmap
 * series; grid, tooltip, legend, data zoom, toolbox (drag-to-zoom) and visual map; the canvas
 * renderer on screen and the SVG renderer for the SVG export.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { init, use as registerModules, type ECharts } from 'echarts/core'
import { BarChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  VisualMapComponent
} from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
import {
  buildChartOption,
  type ChartFormat,
  type ChartOption,
  type ZoomRange
} from './echarts-options'
import type { ChartSettings } from './settings'
import type { ChartShape } from './shape-types'
import type { ChartTheme } from './theme'

registerModules([
  LineChart,
  BarChart,
  ScatterChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  ToolboxComponent,
  VisualMapComponent,
  CanvasRenderer,
  SVGRenderer
])

export type DrawnShape = Exclude<ChartShape, { kind: 'single' }>

export interface ChartCanvasHandle {
  /** The chart as an SVG document. */
  toSvg: () => string
  /** The chart as a PNG data URL (twice the screen resolution). */
  toPng: () => string
  resetZoom: () => void
}

export interface ChartCanvasProps {
  shape: DrawnShape
  settings: ChartSettings
  theme: ChartTheme
  format: ChartFormat
  /** Accessible description of the chart (already translated). */
  label: string
  /** A point of a scatter or an ungrouped time series was clicked: its document index. */
  onOpenDocument?: (index: number) => void
  /** The zoom changed (true while zoomed in). */
  onZoomChange?: (zoomed: boolean) => void
}

const ZOOMABLE = new Set(['timeseries', 'scatter', 'histogram'])

interface ZoomWindow {
  start?: number
  end?: number
}

const ChartCanvas = forwardRef<ChartCanvasHandle, ChartCanvasProps>(function ChartCanvas(
  { shape, settings, theme, format, label, onOpenDocument, onZoomChange },
  ref
) {
  const container = useRef<HTMLDivElement>(null)
  const chart = useRef<ECharts | null>(null)
  const option = useRef<ChartOption | null>(null)
  const zoom = useRef<ZoomRange | undefined>(undefined)
  const kind = useRef<string>('')
  const handlers = useRef({ onOpenDocument, onZoomChange })
  handlers.current = { onOpenDocument, onZoomChange }

  // One ECharts instance per mounted canvas.
  useEffect(() => {
    const element = container.current
    if (!element) return
    const instance = init(element, undefined, { renderer: 'canvas' })
    chart.current = instance
    instance.on('datazoom', () => {
      // The option holds the window in percent, whichever way it was zoomed.
      const zooms = (instance.getOption() as { dataZoom?: ZoomWindow[] }).dataZoom
      const range = zooms?.[0]
      if (typeof range?.start === 'number' && typeof range.end === 'number') {
        zoom.current = { start: range.start, end: range.end }
        handlers.current.onZoomChange?.(range.start > 0 || range.end < 100)
      }
    })
    instance.on('click', (event: unknown) => {
      const data = (event as { data?: unknown }).data
      if (!Array.isArray(data)) return
      const index = Number(data[2])
      if (Number.isInteger(index) && index >= 0) handlers.current.onOpenDocument?.(index)
    })
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(element)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    const instance = chart.current
    if (!instance) return
    // The zoom survives refreshes and style changes, not a change of chart type.
    if (kind.current !== shape.kind) {
      zoom.current = undefined
      handlers.current.onZoomChange?.(false)
    }
    kind.current = shape.kind
    const next = buildChartOption(shape, settings, theme, format, { zoom: zoom.current })
    option.current = next
    instance.setOption(next, { notMerge: true })
    if (ZOOMABLE.has(shape.kind)) {
      // Dragging on the plot selects a range to zoom into.
      instance.dispatchAction({
        type: 'takeGlobalCursor',
        key: 'dataZoomSelect',
        dataZoomSelectActive: true
      })
    }
  }, [shape, settings, theme, format])

  useImperativeHandle(
    ref,
    () => ({
      toSvg: () => {
        const element = container.current
        const current = option.current
        if (!element || !current) return ''
        const svg = init(null, undefined, {
          renderer: 'svg',
          ssr: true,
          width: element.clientWidth,
          height: element.clientHeight
        })
        try {
          svg.setOption({
            ...current,
            backgroundColor: theme.surface,
            dataZoom: undefined,
            toolbox: undefined
          })
          return svg.renderToSVGString()
        } finally {
          svg.dispose()
        }
      },
      toPng: () =>
        chart.current?.getDataURL({
          type: 'png',
          pixelRatio: 2,
          backgroundColor: theme.surface,
          excludeComponents: ['dataZoom', 'toolbox']
        }) ?? '',
      resetZoom: () => {
        zoom.current = undefined
        chart.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })
        handlers.current.onZoomChange?.(false)
      }
    }),
    [theme.surface]
  )

  return <div ref={container} role="img" aria-label={label} className="h-full w-full" />
})

export default ChartCanvas
