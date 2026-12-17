/**
 * ECharts options from a shaped chart and the app theme (features/query-charts.md, "Colours
 * and readability"). Pure: no ECharts runtime is imported here (types only), so it is
 * unit-tested without a DOM and the library stays in the lazily loaded chunk.
 *
 * Rules: categorical colours in a fixed order (never cycled), *Other* in a neutral grey;
 * text, axes, grid and tooltip in the app's tokens; 2 px lines, markers of 8 px; one Y axis;
 * a legend for two or more series; end labels for up to four line series.
 */
import type { ComposeOption } from 'echarts/core'
import type {
  BarSeriesOption,
  HeatmapSeriesOption,
  LineSeriesOption,
  ScatterSeriesOption
} from 'echarts/charts'
import type {
  DataZoomComponentOption,
  GridComponentOption,
  LegendComponentOption,
  ToolboxComponentOption,
  TooltipComponentOption,
  VisualMapComponentOption
} from 'echarts/components'
import type { BarsSettings, ChartSettings, SeriesStyle } from './settings'
import type {
  BarsShape,
  ChartShape,
  HeatmapShape,
  HistogramShape,
  ScatterShape,
  TimeSeriesShape
} from './shape-types'
import type { ChartTheme } from './theme'
import type { BucketUnit } from './time-buckets'

export type ChartOption = ComposeOption<
  | LineSeriesOption
  | BarSeriesOption
  | ScatterSeriesOption
  | HeatmapSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
  | DataZoomComponentOption
  | ToolboxComponentOption
  | VisualMapComponentOption
>

/** Formatting and labels, from the interface language (Intl and i18n). */
export interface ChartFormat {
  number: (value: number) => string
  /** A time on an axis; `span` is the visible range in ms. */
  axisTime: (ms: number, span: number) => string
  /** A time in a tooltip, at the precision of the bucket (null: full date and time). */
  tooltipTime: (ms: number, unit: BucketUnit | null) => string
  weekday: (day: number) => string
  hour: (hour: number) => string
  /** Name of the *Other* series / bar. */
  other: string
  /** Name of the only series (the Y field or "Count"). */
  valueName: string
  /** Note added to tooltips of sampled charts. */
  sampled: string
  /** "Documents" (histogram counts). */
  documents: string
}

export const MARKER_SIZE = 8
const LINE_WIDTH = 2
const MAX_END_LABELS = 4

type SeriesItem = LineSeriesOption | BarSeriesOption | ScatterSeriesOption | HeatmapSeriesOption

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** Colour of the series at `index` (fixed order, never cycled), *Other* grey. */
export function seriesColor(theme: ChartTheme, index: number, other: boolean): string {
  if (other) return theme.other
  return theme.palette[index] ?? theme.other
}

function baseOption(theme: ChartTheme): ChartOption {
  return {
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { color: theme.fg, fontFamily: theme.font, fontSize: 12 },
    tooltip: {
      confine: true,
      backgroundColor: theme.popover,
      borderColor: theme.border,
      borderWidth: 1,
      textStyle: { color: theme.fg, fontFamily: theme.font, fontSize: 12 },
      extraCssText: 'box-shadow: 0 4px 16px rgb(0 0 0 / 0.18); border-radius: 6px;'
    }
  }
}

function axisStyle(theme: ChartTheme): Record<string, unknown> {
  return {
    axisLine: { show: true, lineStyle: { color: theme.borderStrong } },
    axisTick: { show: false },
    axisLabel: { color: theme.fgMuted, hideOverlap: true, fontFamily: theme.font },
    splitLine: { show: false },
    nameTextStyle: { color: theme.fgMuted, fontFamily: theme.font }
  }
}

function valueAxisStyle(theme: ChartTheme): Record<string, unknown> {
  return {
    ...axisStyle(theme),
    axisLine: { show: false },
    splitLine: { show: true, lineStyle: { color: theme.border } }
  }
}

function legend(theme: ChartTheme, names: string[]): LegendComponentOption {
  return {
    show: true,
    type: 'scroll',
    top: 0,
    left: 0,
    icon: 'roundRect',
    itemWidth: 12,
    itemHeight: 8,
    textStyle: { color: theme.fg, fontFamily: theme.font },
    pageTextStyle: { color: theme.fgMuted },
    pageIconColor: theme.fgMuted,
    pageIconInactiveColor: theme.border,
    inactiveColor: theme.border,
    data: names
  }
}

/** Zoom: drag a range on the plot (toolbox select, hidden) and a slim slider below. */
function zoom(theme: ChartTheme, range?: ZoomRange): Pick<ChartOption, 'dataZoom' | 'toolbox'> {
  const window = range ? { start: range.start, end: range.end } : { start: 0, end: 100 }
  return {
    // The toolbox must exist for drag-to-zoom; its icons are empty (the bar has Reset zoom).
    toolbox: {
      show: true,
      itemSize: 1,
      left: -10,
      top: -10,
      showTitle: false,
      feature: {
        dataZoom: {
          yAxisIndex: 'none',
          filterMode: 'none',
          icon: { zoom: 'path://', back: 'path://' },
          brushStyle: { color: theme.accentSubtle, opacity: 0.5 }
        }
      }
    },
    dataZoom: [
      {
        type: 'slider',
        xAxisIndex: 0,
        filterMode: 'none',
        height: 18,
        bottom: 6,
        ...window,
        borderColor: theme.border,
        backgroundColor: 'transparent',
        fillerColor: theme.accentSubtle,
        dataBackground: {
          lineStyle: { color: theme.borderStrong },
          areaStyle: { color: theme.border }
        },
        selectedDataBackground: {
          lineStyle: { color: theme.fgMuted },
          areaStyle: { color: theme.borderStrong }
        },
        handleStyle: { color: theme.surface, borderColor: theme.fgMuted },
        moveHandleStyle: { color: theme.borderStrong },
        textStyle: { color: theme.fgMuted, fontFamily: theme.font },
        labelFormatter: () => ''
      }
    ]
  }
}

export interface ZoomRange {
  start: number
  end: number
}

export interface BuildOptions {
  /** Keeps the zoom of the previous option (a silent refresh, a style change). */
  zoom?: ZoomRange
}

export function buildChartOption(
  shape: Exclude<ChartShape, { kind: 'single' }>,
  settings: ChartSettings,
  theme: ChartTheme,
  format: ChartFormat,
  options: BuildOptions = {}
): ChartOption {
  switch (shape.kind) {
    case 'timeseries':
      return timeSeriesOption(shape, settings.timeseries.style, theme, format, options)
    case 'histogram':
      return histogramOption(shape, theme, format, options)
    case 'bars':
      return barsOption(shape, settings.bars, theme, format)
    case 'scatter':
      return scatterOption(shape, theme, format, options)
    case 'heatmap':
      return heatmapOption(shape, theme, format)
  }
}

/** Display name of a series ('' = the only series, *Other*). */
function nameOf(series: { name: string; other: boolean }, format: ChartFormat): string {
  if (series.other) return format.other
  return series.name === '' ? format.valueName : series.name
}

function timeSpan(shape: TimeSeriesShape | ScatterShape): number {
  let min = Infinity
  let max = -Infinity
  for (const series of shape.series) {
    for (const point of series.points) {
      if (point[0] < min) min = point[0]
      if (point[0] > max) max = point[0]
    }
  }
  return max > min ? max - min : 0
}

function timeSeriesOption(
  shape: TimeSeriesShape,
  style: SeriesStyle,
  theme: ChartTheme,
  format: ChartFormat,
  options: BuildOptions
): ChartOption {
  const names = shape.series.map((s) => nameOf(s, format))
  const multi = shape.series.length > 1
  const endLabels =
    multi && shape.series.length <= MAX_END_LABELS && style !== 'bars' && style !== 'points'
  const span = timeSpan(shape)
  const series: SeriesItem[] = shape.series.map((s, index): SeriesItem => {
    const color = seriesColor(theme, index, s.other)
    const data = s.points.map((point, i) => [point[0], point[1], s.docs?.[i] ?? -1])
    if (style === 'bars') {
      return {
        type: 'bar',
        name: names[index],
        data,
        itemStyle: { color, borderRadius: [2, 2, 0, 0] },
        barMaxWidth: 24,
        emphasis: { focus: 'series' }
      }
    }
    if (style === 'points') {
      return {
        type: 'scatter',
        name: names[index],
        data,
        symbolSize: MARKER_SIZE,
        itemStyle: { color, opacity: 0.85 }
      }
    }
    return {
      type: 'line',
      name: names[index],
      data,
      connectNulls: false,
      showSymbol: style === 'linePoints',
      symbol: 'circle',
      symbolSize: MARKER_SIZE,
      lineStyle: { width: LINE_WIDTH, color },
      itemStyle: { color },
      ...(style === 'area' ? { areaStyle: { color, opacity: 0.16 } } : {}),
      ...(endLabels
        ? {
            endLabel: {
              show: true,
              formatter: '{a}',
              color: theme.fg,
              fontFamily: theme.font,
              width: 88,
              overflow: 'truncate' as const
            }
          }
        : {}),
      emphasis: { focus: 'series' }
    }
  })
  return {
    ...baseOption(theme),
    ...(multi ? { legend: legend(theme, names) } : {}),
    grid: {
      left: 8,
      right: endLabels ? 104 : 16,
      top: multi ? 36 : 16,
      bottom: 40,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    ...zoom(theme, options.zoom),
    xAxis: {
      type: 'time',
      ...axisStyle(theme),
      axisLabel: {
        color: theme.fgMuted,
        hideOverlap: true,
        fontFamily: theme.font,
        formatter: (value: number) => format.axisTime(value, span)
      }
    },
    yAxis: {
      type: 'value',
      ...valueAxisStyle(theme),
      axisLabel: {
        color: theme.fgMuted,
        fontFamily: theme.font,
        formatter: (value: number) => format.number(value)
      }
    },
    tooltip: {
      ...baseOption(theme).tooltip,
      trigger: 'axis',
      axisPointer: {
        type: style === 'bars' ? 'shadow' : 'line',
        lineStyle: { color: theme.fgMuted, type: 'dashed' },
        label: { show: false }
      },
      formatter: (params: unknown) =>
        timeSeriesTooltip(params, shape, format, (i) =>
          seriesColor(theme, i, shape.series[i]?.other ?? false)
        )
    },
    series
  }
}

interface AxisParam {
  seriesIndex?: number
  dataIndex?: number
  value?: unknown
}

function timeSeriesTooltip(
  params: unknown,
  shape: TimeSeriesShape,
  format: ChartFormat,
  colorOf: (index: number) => string
): string {
  const list = (Array.isArray(params) ? params : [params]) as AxisParam[]
  const first = list[0]
  const time = Array.isArray(first?.value) ? Number((first.value as unknown[])[0]) : NaN
  const rows = list.map((param) => {
    const index = param.seriesIndex ?? 0
    const series = shape.series[index]
    const value = Array.isArray(param.value) ? (param.value as unknown[])[1] : undefined
    const exact = series?.exact?.[param.dataIndex ?? -1]
    const text = exact ?? (typeof value === 'number' ? format.number(value) : '–')
    const name = series ? nameOf(series, format) : ''
    return `<div style="display:flex;gap:12px;justify-content:space-between"><span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:${colorOf(index)}"></span>${escapeHtml(name)}</span><b>${escapeHtml(text)}</b></div>`
  })
  const head = Number.isFinite(time) ? escapeHtml(format.tooltipTime(time, shape.bucket)) : ''
  const note = shape.sampled
    ? `<div style="opacity:0.7;margin-top:4px">${escapeHtml(format.sampled)}</div>`
    : ''
  return `<div style="margin-bottom:4px">${head}</div>${rows.join('')}${note}`
}

function histogramOption(
  shape: HistogramShape,
  theme: ChartTheme,
  format: ChartFormat,
  options: BuildOptions
): ChartOption {
  const span = shape.bins.length > 0 ? (shape.bins.at(-1)?.to ?? 0) - (shape.bins[0]?.from ?? 0) : 0
  const label = (value: number): string =>
    shape.time ? format.axisTime(value, span) : format.number(value)
  return {
    ...baseOption(theme),
    grid: {
      left: 8,
      right: 16,
      top: 16,
      bottom: 40,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    ...zoom(theme, options.zoom),
    xAxis: {
      type: 'category',
      ...axisStyle(theme),
      data: shape.bins.map((bin) => label(bin.from))
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      ...valueAxisStyle(theme),
      axisLabel: {
        color: theme.fgMuted,
        fontFamily: theme.font,
        formatter: (v: number) => format.number(v)
      }
    },
    tooltip: {
      ...baseOption(theme).tooltip,
      trigger: 'item',
      formatter: (params: unknown) => {
        const index = (params as AxisParam).dataIndex ?? 0
        const bin = shape.bins[index]
        if (!bin) return ''
        return `${escapeHtml(label(bin.from))} – ${escapeHtml(label(bin.to))}<br/><b>${escapeHtml(format.number(bin.count))}</b> ${escapeHtml(format.documents)}`
      }
    },
    series: [
      {
        type: 'bar',
        name: format.documents,
        data: shape.bins.map((bin) => bin.count),
        barCategoryGap: '6%',
        itemStyle: { color: seriesColor(theme, 0, false), borderRadius: [2, 2, 0, 0] }
      }
    ]
  }
}

function barsOption(
  shape: BarsShape,
  settings: BarsSettings,
  theme: ChartTheme,
  format: ChartFormat
): ChartOption {
  const horizontal = settings.orientation === 'horizontal'
  const labels = shape.bars.map((bar) => (bar.other ? format.other : bar.label))
  const categoryAxis = {
    type: 'category' as const,
    ...axisStyle(theme),
    data: labels,
    ...(horizontal ? { inverse: true } : {}),
    axisLabel: {
      color: theme.fgMuted,
      fontFamily: theme.font,
      hideOverlap: !horizontal,
      interval: horizontal ? 0 : ('auto' as const),
      width: horizontal ? 140 : 96,
      overflow: 'truncate' as const,
      ...(horizontal ? {} : { rotate: labels.length > 8 ? 30 : 0 })
    }
  }
  const valueAxis = {
    type: 'value' as const,
    ...valueAxisStyle(theme),
    axisLabel: {
      color: theme.fgMuted,
      fontFamily: theme.font,
      formatter: (v: number) => format.number(v)
    }
  }
  const showValues = shape.bars.length <= 20
  return {
    ...baseOption(theme),
    grid: {
      left: 8,
      right: horizontal ? 48 : 16,
      top: showValues && !horizontal ? 24 : 16,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: horizontal ? categoryAxis : valueAxis,
    tooltip: {
      ...baseOption(theme).tooltip,
      trigger: 'item',
      formatter: (params: unknown) => {
        const index = (params as AxisParam).dataIndex ?? 0
        const bar = shape.bars[index]
        if (!bar) return ''
        return `${escapeHtml(labels[index] ?? '')}<br/><b>${escapeHtml(format.number(bar.value))}</b> ${escapeHtml(format.valueName)}`
      }
    },
    series: [
      {
        type: 'bar',
        name: format.valueName,
        barMaxWidth: 40,
        data: shape.bars.map((bar) => ({
          value: bar.value,
          itemStyle: {
            color: seriesColor(theme, 0, bar.other),
            borderRadius: horizontal ? [0, 2, 2, 0] : [2, 2, 0, 0]
          }
        })),
        label: {
          show: showValues,
          position: horizontal ? 'right' : 'top',
          color: theme.fgMuted,
          fontFamily: theme.font,
          formatter: (params: unknown) => format.number(Number((params as AxisParam).value ?? 0))
        }
      }
    ]
  }
}

function scatterOption(
  shape: ScatterShape,
  theme: ChartTheme,
  format: ChartFormat,
  options: BuildOptions
): ChartOption {
  const names = shape.series.map((s) => nameOf(s, format))
  const multi = shape.series.length > 1
  const xSpan = timeSpan(shape)
  const axisFor = (time: boolean, value: boolean): Record<string, unknown> => ({
    type: time ? 'time' : 'value',
    scale: true,
    ...(value ? valueAxisStyle(theme) : axisStyle(theme)),
    axisLabel: {
      color: theme.fgMuted,
      fontFamily: theme.font,
      hideOverlap: true,
      formatter: (v: number) => (time ? format.axisTime(v, xSpan) : format.number(v))
    }
  })
  return {
    ...baseOption(theme),
    ...(multi ? { legend: legend(theme, names) } : {}),
    grid: {
      left: 8,
      right: 16,
      top: multi ? 36 : 16,
      bottom: 40,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    ...zoom(theme, options.zoom),
    xAxis: axisFor(shape.xTime, false),
    yAxis: axisFor(shape.yTime, true),
    tooltip: {
      ...baseOption(theme).tooltip,
      trigger: 'item',
      formatter: (params: unknown) => {
        const p = params as AxisParam
        const value = Array.isArray(p.value) ? (p.value as number[]) : []
        const series = shape.series[p.seriesIndex ?? 0]
        const x = Number(value[0])
        const y = Number(value[1])
        const xText = shape.xTime ? format.tooltipTime(x, null) : format.number(x)
        const yText = shape.yTime ? format.tooltipTime(y, null) : format.number(y)
        const head = multi && series ? `${escapeHtml(nameOf(series, format))}<br/>` : ''
        const note = shape.sampled
          ? `<div style="opacity:0.7;margin-top:4px">${escapeHtml(format.sampled)}</div>`
          : ''
        return `${head}${escapeHtml(xText)}, <b>${escapeHtml(yText)}</b>${note}`
      }
    },
    series: shape.series.map((s, index): SeriesItem => ({
      type: 'scatter',
      name: names[index],
      data: s.points,
      symbolSize: MARKER_SIZE,
      itemStyle: { color: seriesColor(theme, index, s.other), opacity: s.other ? 0.6 : 0.8 },
      emphasis: { focus: 'series' }
    }))
  }
}

function heatmapOption(shape: HeatmapShape, theme: ChartTheme, format: ChartFormat): ChartOption {
  const hours = Array.from({ length: 24 }, (_, h) => format.hour(h))
  const days = Array.from({ length: 7 }, (_, d) => format.weekday(d))
  return {
    ...baseOption(theme),
    grid: {
      left: 8,
      right: 16,
      top: 8,
      bottom: 56,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    xAxis: {
      type: 'category',
      ...axisStyle(theme),
      axisLine: { show: false },
      data: hours,
      splitArea: { show: false }
    },
    yAxis: {
      type: 'category',
      ...axisStyle(theme),
      axisLine: { show: false },
      data: days,
      inverse: true
    },
    visualMap: {
      type: 'continuous',
      min: Math.min(shape.min, shape.max === shape.min ? 0 : shape.min),
      max: shape.max,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      itemHeight: 160,
      itemWidth: 10,
      inRange: { color: [...theme.heat] },
      // Ends of the scale: high on the right of the horizontal bar.
      text: [
        format.number(shape.max),
        format.number(Math.min(shape.min, shape.max === shape.min ? 0 : shape.min))
      ],
      textGap: 8,
      textStyle: { color: theme.fgMuted, fontFamily: theme.font },
      formatter: (value: unknown) => format.number(Number(value))
    },
    tooltip: {
      ...baseOption(theme).tooltip,
      trigger: 'item',
      formatter: (params: unknown) => {
        const value = (params as AxisParam).value as number[] | undefined
        if (!value) return ''
        return `${escapeHtml(days[value[1] ?? 0] ?? '')} ${escapeHtml(hours[value[0] ?? 0] ?? '')}<br/><b>${escapeHtml(format.number(value[2] ?? 0))}</b> ${escapeHtml(format.valueName)}`
      }
    },
    series: [
      {
        type: 'heatmap',
        name: format.valueName,
        data: shape.cells,
        itemStyle: { borderColor: theme.surface, borderWidth: 2, borderRadius: 2 },
        emphasis: { itemStyle: { borderColor: theme.fg, borderWidth: 1 } }
      }
    ]
  }
}
