import { useTranslation } from 'react-i18next'
import { Select } from '@renderer/components/ui/Select'
import { FieldInput } from './FieldInput'
import type { FieldInfo } from './field-discovery'
import {
  AGGREGATES,
  MAX_HISTOGRAM_BINS,
  SERIES_STYLES,
  SINGLE_AGGREGATES,
  TIME_BUCKETS,
  TOP_N,
  fixTimeSeries,
  type Aggregate,
  type ChartSettings,
  type SingleAggregate,
  type TimeBucket
} from './settings'

interface TypeSettingsProps {
  settings: ChartSettings
  onChange: (settings: ChartSettings) => void
  fields: readonly FieldInfo[]
  total: number
}

const BIN_CHOICES = [0, 5, 10, 20, 30, 50, MAX_HISTOGRAM_BINS] as const

/** A value field replaces the count: it starts as a sum. */
function valuePatch(y: string, aggregate: Aggregate): { y: string; aggregate: Aggregate } {
  return { y, aggregate: y !== '' && aggregate === 'count' ? 'sum' : aggregate }
}

/** The fields and options of the chosen chart type. */
export function TypeSettings({
  settings,
  onChange,
  fields,
  total
}: TypeSettingsProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const common = { fields, total }
  const aggregateOptions = AGGREGATES.map((value) => ({ value, label: t(`aggregate.${value}`) }))

  switch (settings.type) {
    case 'timeseries': {
      const ts = settings.timeseries
      const set = (patch: Partial<typeof ts>): void =>
        onChange({ ...settings, timeseries: fixTimeSeries({ ...ts, ...patch }) })
      const buckets = TIME_BUCKETS.filter((bucket) => bucket !== 'none' || ts.y !== '')
      return (
        <>
          <FieldInput
            {...common}
            label={t('field.x')}
            role="timeOrObjectId"
            value={ts.x}
            placeholder={t('field.pick')}
            onChange={(x) => set({ x })}
          />
          <FieldInput
            {...common}
            label={t('field.y')}
            role="number"
            value={ts.y}
            placeholder={t('field.count')}
            onChange={(y) => set(valuePatch(y, ts.aggregate))}
          />
          <Select
            label={t('field.bucket')}
            value={ts.bucket}
            onChange={(bucket: TimeBucket) => set({ bucket })}
            options={buckets.map((value) => ({ value, label: t(`bucket.${value}`) }))}
          />
          {ts.y !== '' && ts.bucket !== 'none' && (
            <Select
              label={t('field.aggregate')}
              value={ts.aggregate}
              onChange={(aggregate: Aggregate) => set({ aggregate })}
              options={aggregateOptions}
            />
          )}
          <Select
            label={t('field.style')}
            value={ts.style}
            onChange={(style) => set({ style })}
            options={SERIES_STYLES.map((value) => ({ value, label: t(`style.${value}`) }))}
          />
          <FieldInput
            {...common}
            label={t('field.splitBy')}
            role="category"
            value={ts.splitBy}
            placeholder={t('field.none')}
            onChange={(splitBy) => set({ splitBy })}
          />
        </>
      )
    }
    case 'histogram': {
      const hist = settings.histogram
      return (
        <>
          <FieldInput
            {...common}
            label={t('field.value')}
            role="numberOrTime"
            value={hist.field}
            placeholder={t('field.pick')}
            onChange={(field) => onChange({ ...settings, histogram: { ...hist, field } })}
          />
          <Select
            label={t('field.bins')}
            value={String(hist.bins)}
            onChange={(bins) =>
              onChange({ ...settings, histogram: { ...hist, bins: Number(bins) } })
            }
            options={BIN_CHOICES.map((value) => ({
              value: String(value),
              label: value === 0 ? t('bins.auto') : t('bins.count', { count: value })
            }))}
          />
        </>
      )
    }
    case 'bars': {
      const bars = settings.bars
      const set = (patch: Partial<typeof bars>): void =>
        onChange({ ...settings, bars: { ...bars, ...patch } })
      return (
        <>
          <FieldInput
            {...common}
            label={t('field.category')}
            role="category"
            value={bars.category}
            placeholder={t('field.pick')}
            onChange={(category) => set({ category })}
          />
          <FieldInput
            {...common}
            label={t('field.y')}
            role="number"
            value={bars.y}
            placeholder={t('field.count')}
            onChange={(y) => set(valuePatch(y, bars.aggregate))}
          />
          {bars.y !== '' && (
            <Select
              label={t('field.aggregate')}
              value={bars.aggregate}
              onChange={(aggregate: Aggregate) => set({ aggregate })}
              options={aggregateOptions}
            />
          )}
          <Select
            label={t('field.topN')}
            value={String(bars.topN)}
            onChange={(value) => {
              const topN = TOP_N.find((n) => String(n) === value)
              if (topN) set({ topN })
            }}
            options={TOP_N.map((n) => ({ value: String(n), label: t('topN', { count: n }) }))}
          />
          <Select
            label={t('field.sortBy')}
            value={bars.sortBy}
            onChange={(sortBy) => set({ sortBy })}
            options={[
              { value: 'value', label: t('sortBy.value') },
              { value: 'label', label: t('sortBy.label') }
            ]}
          />
          <Select
            label={t('field.orientation')}
            value={bars.orientation}
            onChange={(orientation) => set({ orientation })}
            options={[
              { value: 'vertical', label: t('orientation.vertical') },
              { value: 'horizontal', label: t('orientation.horizontal') }
            ]}
          />
        </>
      )
    }
    case 'scatter': {
      const sc = settings.scatter
      const set = (patch: Partial<typeof sc>): void =>
        onChange({ ...settings, scatter: { ...sc, ...patch } })
      return (
        <>
          <FieldInput
            {...common}
            label={t('field.xAxis')}
            role="numberOrTime"
            value={sc.x}
            placeholder={t('field.pick')}
            onChange={(x) => set({ x })}
          />
          <FieldInput
            {...common}
            label={t('field.yAxis')}
            role="numberOrTime"
            value={sc.y}
            placeholder={t('field.pick')}
            onChange={(y) => set({ y })}
          />
          <FieldInput
            {...common}
            label={t('field.colorBy')}
            role="category"
            value={sc.colorBy}
            placeholder={t('field.none')}
            onChange={(colorBy) => set({ colorBy })}
          />
        </>
      )
    }
    case 'heatmap': {
      const heat = settings.heatmap
      const set = (patch: Partial<typeof heat>): void =>
        onChange({ ...settings, heatmap: { ...heat, ...patch } })
      return (
        <>
          <FieldInput
            {...common}
            label={t('field.date')}
            role="timeOrObjectId"
            value={heat.field}
            placeholder={t('field.pick')}
            onChange={(field) => set({ field })}
          />
          <FieldInput
            {...common}
            label={t('field.cell')}
            role="number"
            value={heat.y}
            placeholder={t('field.count')}
            onChange={(y) => set(valuePatch(y, heat.aggregate))}
          />
          {heat.y !== '' && (
            <Select
              label={t('field.aggregate')}
              value={heat.aggregate}
              onChange={(aggregate: Aggregate) => set({ aggregate })}
              options={aggregateOptions}
            />
          )}
        </>
      )
    }
    case 'single': {
      const single = settings.single
      const set = (patch: Partial<typeof single>): void =>
        onChange({ ...settings, single: { ...single, ...patch } })
      return (
        <>
          <Select
            label={t('field.aggregate')}
            value={single.aggregate}
            onChange={(aggregate: SingleAggregate) => set({ aggregate })}
            options={SINGLE_AGGREGATES.map((value) => ({ value, label: t(`aggregate.${value}`) }))}
          />
          {single.aggregate !== 'count' && (
            <FieldInput
              {...common}
              label={t('field.value')}
              role="number"
              value={single.field}
              placeholder={t('field.pick')}
              onChange={(field) => set({ field })}
            />
          )}
        </>
      )
    }
  }
}
