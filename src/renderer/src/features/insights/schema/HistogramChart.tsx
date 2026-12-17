import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SCHEMA_HISTOGRAM_VALUES,
  type Histogram,
  type HistogramBin
} from '@shared/types/schema-analysis'
import { useFormat } from '@renderer/lib/i18n'
import { useChartTheme } from '../../charts/theme'
import { histogramOption } from '../chart/chart-options'
import { LazyInsightsChart } from '../chart/LazyInsightsChart'

const DAY = 86_400_000

/** Bars of a histogram: numbers, or times (dates and ObjectId creation times). */
export function HistogramChart({
  histogram,
  kind,
  field
}: {
  histogram: Histogram
  kind: 'numbers' | 'dates' | 'objectIds'
  field: string
}): React.JSX.Element | null {
  const { t } = useTranslation('insights')
  const { formatNumber, formatDateTime } = useFormat()
  const theme = useChartTheme()
  const bins = histogram.bins
  const option = useMemo(() => {
    const first = bins[0]
    const last = bins[bins.length - 1]
    const span = first && last ? last.to - first.from : 0
    const timeText = (ms: number): string =>
      formatDateTime(
        ms,
        span < 2 * DAY ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'medium' }
      )
    const perValue = bins.length > 0 && bins.every((bin) => bin.to - bin.from === 1)
    const numberText = (value: number): string =>
      formatNumber(value, {
        maximumFractionDigits: 2,
        notation: Math.abs(value) >= 1e6 ? 'compact' : 'standard'
      })
    const label = (value: number): string =>
      kind === 'numbers' ? numberText(value) : timeText(value)
    return histogramOption(bins, theme, {
      axis: (bin: HistogramBin) => label(bin.from),
      range: (bin: HistogramBin) =>
        kind === 'numbers' && perValue ? label(bin.from) : `${label(bin.from)} – ${label(bin.to)}`,
      count: (n: number) => formatNumber(n)
    })
  }, [bins, theme, kind, formatNumber, formatDateTime])
  if (bins.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <div className="h-36">
        <LazyInsightsChart
          option={option}
          label={t('schema.detail.histogramLabel', { kind: t(`schema.kinds.${kind}`), field })}
        />
      </div>
      {histogram.approximate && (
        <p className="text-ui-xs text-fg-muted">
          {t('schema.detail.histogramApproximate', { count: SCHEMA_HISTOGRAM_VALUES })}
        </p>
      )}
    </div>
  )
}
