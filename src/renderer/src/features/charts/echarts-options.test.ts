import { describe, expect, it } from 'vitest'
import { buildChartOption, seriesColor, type ChartFormat } from './echarts-options'
import { createChartSettings } from './settings'
import { chartTheme, DARK_PALETTE, LIGHT_PALETTE } from './theme'
import type { TimeSeriesShape } from './shape-types'

const format: ChartFormat = {
  number: String,
  axisTime: String,
  tooltipTime: String,
  weekday: String,
  hour: String,
  other: 'Other',
  valueName: 'Count',
  sampled: 'sampled',
  documents: 'documents'
}

function timeSeries(names: string[], other = false): TimeSeriesShape {
  return {
    kind: 'timeseries',
    bucket: 'day',
    sampled: false,
    plotted: 1,
    skipped: 0,
    series: [
      ...names.map((name) => ({ name, other: false, points: [[0, 1]] as [number, number][] })),
      ...(other ? [{ name: '', other: true, points: [[0, 1]] as [number, number][] }] : [])
    ]
  }
}

interface SeriesLike {
  lineStyle?: { color?: string; width?: number }
  endLabel?: { show?: boolean }
}

describe('theme', () => {
  it('uses the validated palette of each theme and the muted text colour for Other', () => {
    const light = chartTheme(false)
    const dark = chartTheme(true)
    expect(light.palette).toEqual(LIGHT_PALETTE)
    expect(dark.palette).toEqual(DARK_PALETTE)
    expect(seriesColor(light, 0, false)).toBe('#257de0')
    expect(seriesColor(light, 2, true)).toBe(light.fgMuted)
    // Never cycled: beyond the palette, grey.
    expect(seriesColor(light, 8, false)).toBe(light.other)
  })

  it('reads the app tokens', () => {
    const theme = chartTheme(false, (name) => (name === '--mg-fg' ? ' #123456 ' : ''))
    expect(theme.fg).toBe('#123456')
  })
})

describe('buildChartOption', () => {
  const settings = createChartSettings()
  const theme = chartTheme(false)

  it('draws one series without legend', () => {
    const option = buildChartOption(timeSeries(['']), settings, theme, format)
    expect(option.legend).toBeUndefined()
    const [series] = option.series as SeriesLike[]
    expect(series?.lineStyle).toMatchObject({ width: 2, color: '#257de0' })
  })

  it('adds a legend and end labels for 2–4 line series, Other in grey', () => {
    const option = buildChartOption(timeSeries(['a', 'b'], true), settings, theme, format)
    expect(option.legend).toMatchObject({ data: ['a', 'b', 'Other'] })
    const series = option.series as SeriesLike[]
    expect(series.map((s) => s.lineStyle?.color)).toEqual(['#257de0', '#f47230', theme.fgMuted])
    expect(series.every((s) => s.endLabel?.show)).toBe(true)
  })

  it('drops end labels beyond four series', () => {
    const option = buildChartOption(timeSeries(['a', 'b', 'c', 'd', 'e']), settings, theme, format)
    expect((option.series as SeriesLike[]).some((s) => s.endLabel)).toBe(false)
  })

  it('colours the heatmap with one hue', () => {
    const option = buildChartOption(
      { kind: 'heatmap', cells: [[0, 0, 1]], min: 1, max: 1, plotted: 1, skipped: 0 },
      { ...settings, type: 'heatmap' },
      theme,
      format
    )
    expect(option.visualMap).toMatchObject({ inRange: { color: theme.heat } })
  })

  it('keeps a zoom window', () => {
    const option = buildChartOption(timeSeries(['']), settings, theme, format, {
      zoom: { start: 20, end: 60 }
    })
    expect(option.dataZoom).toMatchObject([{ start: 20, end: 60 }])
  })
})
