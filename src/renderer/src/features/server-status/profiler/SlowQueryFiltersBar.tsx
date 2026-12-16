import { useTranslation } from 'react-i18next'
import { SLOW_QUERY_SORTS, type SlowQuerySort } from '@shared/types/server-status'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { useFormat } from '@renderer/lib/i18n'
import { PROFILE_OPS, SLOW_QUERY_LIMITS, type SlowQueryFilters } from './profiler-model'

const ALL = '*'

/** Collection, minimum duration, operation, sort and how many entries to read. */
export function SlowQueryFiltersBar({
  filters,
  onChange
}: {
  filters: SlowQueryFilters
  onChange: (filters: SlowQueryFilters) => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber } = useFormat()
  const set = (patch: Partial<SlowQueryFilters>): void => onChange({ ...filters, ...patch })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label={t('slow.filterCollection')}
        placeholder={t('slow.filterCollectionPlaceholder')}
        value={filters.collection}
        onChange={(event) => set({ collection: event.target.value })}
        spellCheck={false}
        autoComplete="off"
        className="w-48"
        mono
      />
      <Input
        aria-label={t('slow.filterMinMillis')}
        placeholder={t('slow.filterMinMillisPlaceholder')}
        value={filters.minMillis}
        onChange={(event) => set({ minMillis: event.target.value })}
        inputMode="numeric"
        className="w-40"
      />
      <NativeSelect
        ariaLabel={t('slow.filterOp')}
        value={filters.op === '' ? ALL : filters.op}
        onChange={(value) => set({ op: value === ALL ? '' : value })}
        // `op` values are MongoDB names: shown as they are.
        options={[ALL, ...PROFILE_OPS].map((op) => ({
          value: op,
          label: op === ALL ? t('filters.anyType') : op
        }))}
        className="w-36"
      />
      <NativeSelect<SlowQuerySort>
        ariaLabel={t('slow.sort')}
        value={filters.sort}
        onChange={(sort) => set({ sort })}
        options={SLOW_QUERY_SORTS.map((sort) => ({ value: sort, label: t(`slow.sortBy.${sort}`) }))}
        className="w-48"
      />
      <NativeSelect
        ariaLabel={t('slow.limit')}
        value={String(filters.limit)}
        onChange={(value) => set({ limit: Number(value) })}
        options={SLOW_QUERY_LIMITS.map((limit) => ({
          value: String(limit),
          label: t('slow.limitValue', { limit: formatNumber(limit) })
        }))}
        className="w-36"
      />
    </div>
  )
}
