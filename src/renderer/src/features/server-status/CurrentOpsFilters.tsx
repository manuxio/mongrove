import { useTranslation } from 'react-i18next'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { Checkbox } from '../mcp/Checkbox'
import { MIN_SECS_CHOICES, type CurrentOpsFilter } from './current-ops'

const ALL = '*'

/** "Only slower than", namespace, type, text and "include idle and system". */
export function CurrentOpsFilters({
  filter,
  onChange,
  types,
  includeIdle
}: {
  filter: CurrentOpsFilter
  onChange: (filter: CurrentOpsFilter) => void
  types: readonly string[]
  includeIdle?: { value: boolean; onChange: (value: boolean) => void }
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const set = (patch: Partial<CurrentOpsFilter>): void => onChange({ ...filter, ...patch })
  const typeOptions = [ALL, ...new Set([...types, ...(filter.type ? [filter.type] : [])])]
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect
        ariaLabel={t('filters.minSecs')}
        value={String(filter.minSecs)}
        onChange={(value) => set({ minSecs: Number(value) })}
        options={MIN_SECS_CHOICES.map((secs) => ({
          value: String(secs),
          label: secs === 0 ? t('filters.anyDuration') : t('filters.slowerThan', { seconds: secs })
        }))}
        className="w-48"
      />
      <NativeSelect
        ariaLabel={t('filters.type')}
        value={filter.type === '' ? ALL : filter.type}
        onChange={(value) => set({ type: value === ALL ? '' : value })}
        // Operation types are MongoDB names: shown as they are.
        options={typeOptions.map((type) => ({
          value: type,
          label: type === ALL ? t('filters.anyType') : type
        }))}
        className="w-40"
      />
      <Input
        aria-label={t('filters.namespace')}
        placeholder={t('filters.namespacePlaceholder')}
        value={filter.ns}
        onChange={(event) => set({ ns: event.target.value })}
        spellCheck={false}
        autoComplete="off"
        className="w-48"
        mono
      />
      <Input
        type="search"
        aria-label={t('filters.text')}
        placeholder={t('filters.textPlaceholder')}
        value={filter.text}
        onChange={(event) => set({ text: event.target.value })}
        spellCheck={false}
        autoComplete="off"
        className="w-56"
      />
      {includeIdle && (
        <Checkbox
          checked={includeIdle.value}
          onChange={includeIdle.onChange}
          label={t('filters.includeIdle')}
        />
      )}
    </div>
  )
}
