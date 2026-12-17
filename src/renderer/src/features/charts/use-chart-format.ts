import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableLabels } from './chart-table'
import type { ChartFormat } from './echarts-options'
import type { ChartSettings } from './settings'
import type { BucketUnit } from './time-buckets'

const DAY = 86_400_000

/** The Y of the chart: its value field and how it is aggregated ('' field = count). */
function valueOf(settings: ChartSettings): { field: string; aggregate: string | null } {
  switch (settings.type) {
    case 'timeseries': {
      const { y, bucket, aggregate } = settings.timeseries
      return { field: y, aggregate: bucket === 'none' ? null : aggregate }
    }
    case 'bars':
      return { field: settings.bars.y, aggregate: settings.bars.aggregate }
    case 'heatmap':
      return { field: settings.heatmap.y, aggregate: settings.heatmap.aggregate }
    case 'scatter':
      return { field: settings.scatter.y, aggregate: null }
    case 'single':
      return settings.single.aggregate === 'count'
        ? { field: '', aggregate: null }
        : { field: settings.single.field, aggregate: null }
    case 'histogram':
      return { field: '', aggregate: null }
  }
}

function xFieldOf(settings: ChartSettings): string {
  switch (settings.type) {
    case 'timeseries':
      return settings.timeseries.x
    case 'scatter':
      return settings.scatter.x
    case 'histogram':
      return settings.histogram.field
    case 'heatmap':
      return settings.heatmap.field
    case 'bars':
      return settings.bars.category
    case 'single':
      return ''
  }
}

export interface ChartFormatting {
  format: ChartFormat
  labels: TableLabels
  formatNumber: (value: number) => string
  formatTime: (ms: number) => string
}

/** Numbers and times with `Intl` in the interface language, in the chart's time zone. */
export function useChartFormat(settings: ChartSettings): ChartFormatting {
  const { t, i18n } = useTranslation('charts')
  const language = i18n.language
  const utc = settings.timeZone === 'utc'
  const { field: valueField, aggregate: valueAggregate } = valueOf(settings)
  const xField = xFieldOf(settings)
  return useMemo(() => {
    const zone = utc ? { timeZone: 'UTC' } : {}
    const numberFormat = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })
    const compact = new Intl.NumberFormat(language, {
      notation: 'compact',
      maximumFractionDigits: 1
    })
    const number = (value: number): string =>
      Math.abs(value) >= 1_000_000 ? compact.format(value) : numberFormat.format(value)
    const dateTime = new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'medium',
      ...zone
    })
    const formats = {
      minute: new Intl.DateTimeFormat(language, {
        dateStyle: 'medium',
        timeStyle: 'short',
        ...zone
      }),
      day: new Intl.DateTimeFormat(language, { dateStyle: 'medium', ...zone }),
      month: new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', ...zone }),
      axisTime: new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', ...zone }),
      axisDay: new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', ...zone }),
      axisMonth: new Intl.DateTimeFormat(language, { month: 'short', year: 'numeric', ...zone }),
      axisDayTime: new Intl.DateTimeFormat(language, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        ...zone
      })
    }
    const weekdayFormat = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' })
    // 2024-01-01 was a Monday.
    const weekday = (day: number): string => weekdayFormat.format(Date.UTC(2024, 0, 1 + day))
    const tooltipTime = (ms: number, unit: BucketUnit | null): string => {
      switch (unit) {
        case 'minute':
        case 'hour':
          return formats.minute.format(ms)
        case 'day':
          return formats.day.format(ms)
        case 'week':
          return t('format.weekOf', { date: formats.day.format(ms) })
        case 'month':
          return formats.month.format(ms)
        default:
          return dateTime.format(ms)
      }
    }
    const axisTime = (ms: number, span: number): string => {
      if (span <= 2 * DAY) return formats.axisTime.format(ms)
      if (span <= 7 * DAY) return formats.axisDayTime.format(ms)
      if (span <= 400 * DAY) return formats.axisDay.format(ms)
      return formats.axisMonth.format(ms)
    }
    const valueName =
      valueField === ''
        ? t('chart.count')
        : valueAggregate === null
          ? valueField
          : t('single.of', { aggregate: t(`aggregate.${valueAggregate}`), field: valueField })
    const format: ChartFormat = {
      number,
      axisTime,
      tooltipTime,
      weekday,
      hour: (hour) => String(hour).padStart(2, '0'),
      other: t('chart.other'),
      valueName,
      sampled: t('chart.sampled'),
      documents: t('chart.documents')
    }
    const labels: TableLabels = {
      x: xField === '' ? t('table.x') : xField,
      y: valueName,
      series: t('table.series'),
      from: t('table.from'),
      to: t('table.to'),
      count: t('chart.count'),
      category: xField === '' ? t('table.category') : xField,
      weekday: t('table.weekday'),
      hour: t('table.hour'),
      other: t('chart.other'),
      valueName,
      weekdayName: weekday
    }
    return { format, labels, formatNumber: number, formatTime: (ms: number) => dateTime.format(ms) }
  }, [language, utc, valueField, valueAggregate, xField, t])
}
