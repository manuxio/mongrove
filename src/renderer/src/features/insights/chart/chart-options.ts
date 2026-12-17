/**
 * ECharts options of the statistics and schema charts (features/database-statistics.md,
 * features/schema-analysis.md). Pure (ECharts types only), so the library stays in the lazy
 * chunk; colours and text from the app theme, as in the Chart view.
 */
import type { ComposeOption } from 'echarts/core'
import type { BarSeriesOption } from 'echarts/charts'
import type {
  GridComponentOption,
  LegendComponentOption,
  TooltipComponentOption
} from 'echarts/components'
import type { HistogramBin } from '@shared/types/schema-analysis'
import type { ChartTheme } from '../../charts/theme'

export type InsightsChartOption = ComposeOption<
  BarSeriesOption | GridComponentOption | LegendComponentOption | TooltipComponentOption
>

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function base(theme: ChartTheme): InsightsChartOption {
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

const AXIS_LABEL = (theme: ChartTheme): Record<string, unknown> => ({
  color: theme.fgMuted,
  fontFamily: theme.font,
  hideOverlap: true
})

export interface SizeBar {
  name: string
  storage: number
  indexes: number
}

/** The `limit` largest collections by storage plus index size, largest first. */
export function largestCollections(bars: readonly SizeBar[], limit: number): SizeBar[] {
  return [...bars]
    .sort((a, b) => b.storage + b.indexes - (a.storage + a.indexes) || (a.name < b.name ? -1 : 1))
    .slice(0, limit)
}

/** Horizontal stacked bars: storage and index size per collection (largest on top). */
export function sizeBarsOption(
  bars: readonly SizeBar[],
  theme: ChartTheme,
  texts: { storage: string; indexes: string; bytes: (n: number) => string }
): InsightsChartOption {
  const ordered = [...bars].reverse()
  const names = ordered.map((b) => b.name)
  const tooltipRow = (color: string, label: string, value: number): string =>
    `<div style="display:flex;gap:8px;align-items:center"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${color}"></span>${escapeHtml(label)}<b style="margin-left:auto;padding-left:12px">${escapeHtml(texts.bytes(value))}</b></div>`
  return {
    ...base(theme),
    legend: {
      show: true,
      top: 0,
      left: 0,
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { color: theme.fg, fontFamily: theme.font },
      data: [texts.storage, texts.indexes]
    },
    grid: {
      left: 8,
      right: 24,
      top: 28,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    xAxis: {
      type: 'value',
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: true, lineStyle: { color: theme.border } },
      axisLabel: { ...AXIS_LABEL(theme), formatter: (value: number) => texts.bytes(value) }
    },
    yAxis: {
      type: 'category',
      data: names,
      axisLine: { show: true, lineStyle: { color: theme.borderStrong } },
      axisTick: { show: false },
      axisLabel: {
        ...AXIS_LABEL(theme),
        hideOverlap: false,
        width: 160,
        overflow: 'truncate'
      }
    },
    tooltip: {
      ...base(theme).tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? (params as { dataIndex: number }[]) : []
        const bar = ordered[list[0]?.dataIndex ?? -1]
        if (!bar) return ''
        return [
          `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(bar.name)}</div>`,
          tooltipRow(theme.palette[0] ?? theme.fg, texts.storage, bar.storage),
          tooltipRow(theme.palette[1] ?? theme.fg, texts.indexes, bar.indexes)
        ].join('')
      }
    },
    series: [
      {
        type: 'bar',
        name: texts.storage,
        stack: 'size',
        data: ordered.map((b) => b.storage),
        itemStyle: { color: theme.palette[0] },
        barMaxWidth: 18
      },
      {
        type: 'bar',
        name: texts.indexes,
        stack: 'size',
        data: ordered.map((b) => b.indexes),
        itemStyle: { color: theme.palette[1], borderRadius: [0, 2, 2, 0] },
        barMaxWidth: 18
      }
    ]
  }
}

/** Vertical bars of a histogram; `label` prints a bin's start (axis) and range (tooltip). */
export function histogramOption(
  bins: readonly HistogramBin[],
  theme: ChartTheme,
  texts: {
    axis: (bin: HistogramBin) => string
    range: (bin: HistogramBin) => string
    count: (n: number) => string
  }
): InsightsChartOption {
  return {
    ...base(theme),
    grid: {
      left: 8,
      right: 8,
      top: 8,
      bottom: 8,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    xAxis: {
      type: 'category',
      data: bins.map((bin) => texts.axis(bin)),
      axisLine: { show: true, lineStyle: { color: theme.borderStrong } },
      axisTick: { show: false },
      axisLabel: AXIS_LABEL(theme)
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: true, lineStyle: { color: theme.border } },
      axisLabel: { ...AXIS_LABEL(theme), formatter: (value: number) => texts.count(value) }
    },
    tooltip: {
      ...base(theme).tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? (params as { dataIndex: number }[]) : []
        const bin = bins[list[0]?.dataIndex ?? -1]
        if (!bin) return ''
        return `<div>${escapeHtml(texts.range(bin))}</div><b>${escapeHtml(texts.count(bin.count))}</b>`
      }
    },
    series: [
      {
        type: 'bar',
        data: bins.map((bin) => bin.count),
        itemStyle: { color: theme.palette[0], borderRadius: [2, 2, 0, 0] },
        barCategoryGap: '8%'
      }
    ]
  }
}
