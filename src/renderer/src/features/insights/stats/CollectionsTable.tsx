import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { CollectionStatsRow } from '@shared/types/stats'
import { Badge } from '@renderer/components/ui/Badge'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { cx } from '@renderer/components/ui/cx'
import { useFormat } from '@renderer/lib/i18n'
import {
  DEFAULT_COLLECTION_SORT,
  nextSort,
  sortCollections,
  type CollectionColumn,
  type CollectionSort
} from './collections-sort'

const TH = 'px-3 py-2 text-ui-sm font-semibold text-fg-muted whitespace-nowrap'
const TD = 'px-3 py-1.5 align-middle'

interface Column {
  id: CollectionColumn
  numeric: boolean
}

const COLUMNS: Column[] = [
  { id: 'name', numeric: false },
  { id: 'count', numeric: true },
  { id: 'size', numeric: true },
  { id: 'storageSize', numeric: true },
  { id: 'nindexes', numeric: true },
  { id: 'totalIndexSize', numeric: true },
  { id: 'avgObjSize', numeric: true }
]

/**
 * The collections of a database with their storage numbers; every column sorts (largest
 * storage first by default). A name opens the collection's statistics.
 */
export function CollectionsTable({
  rows,
  label,
  onOpen
}: {
  rows: CollectionStatsRow[]
  label: string
  onOpen: (collection: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatBytes, formatNumber } = useFormat()
  const [sort, setSort] = useState<CollectionSort>(DEFAULT_COLLECTION_SORT)
  const sorted = useMemo(() => sortCollections(rows, sort), [rows, sort])

  const cell = (row: CollectionStatsRow, column: CollectionColumn): React.ReactNode => {
    if (column === 'name') return null
    const value = row.storage?.[column]
    if (value === undefined) {
      const reason =
        row.type === 'view'
          ? undefined
          : row.error?.code === QUERY_ERROR_CODES.notAuthorized
            ? t('database.rowNotAllowed')
            : t('database.rowUnavailable')
      return (
        <span className="text-fg-muted" title={reason}>
          {t('common.unknown')}
        </span>
      )
    }
    return column === 'count' || column === 'nindexes'
      ? formatNumber(value)
      : formatBytes(Math.round(value))
  }

  return (
    <div className="overflow-x-auto rounded-panel border border-border">
      <table className="w-full border-collapse" aria-label={label}>
        <thead className="border-b border-border bg-surface-muted">
          <tr>
            {COLUMNS.map((column) => {
              const active = sort.column === column.id
              const title = t(`database.columns.${column.id}`)
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={
                    active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined
                  }
                  className={cx(TH, column.numeric ? 'text-right' : 'text-left')}
                >
                  <button
                    type="button"
                    onClick={() => setSort((current) => nextSort(current, column.id))}
                    title={t('database.sortBy', { column: title })}
                    className={cx(
                      'inline-flex items-center gap-1 rounded-control hover:text-fg focus-visible:outline-2 focus-visible:outline-accent',
                      active && 'text-fg'
                    )}
                  >
                    {title}
                    <ChevronDownIcon
                      aria-hidden="true"
                      className={cx(
                        'size-3 transition-transform',
                        active ? 'opacity-100' : 'opacity-0',
                        active && sort.direction === 'asc' && 'rotate-180'
                      )}
                    />
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={row.name}
              className="border-b border-border last:border-b-0 hover:bg-surface-muted/60"
            >
              <td className={cx(TD, 'max-w-[24rem]')}>
                <span className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpen(row.name)}
                    title={t('database.openCollection', { collection: row.name })}
                    className="min-w-0 truncate text-left font-medium text-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {row.name}
                  </button>
                  {row.type === 'view' && <Badge>{t('database.view')}</Badge>}
                  {row.type === 'timeseries' && <Badge>{t('database.timeseries')}</Badge>}
                </span>
              </td>
              {COLUMNS.slice(1).map((column) => (
                <td key={column.id} className={cx(TD, 'text-right whitespace-nowrap tabular-nums')}>
                  {cell(row, column.id)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
