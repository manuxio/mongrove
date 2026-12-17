import { useTranslation } from 'react-i18next'
import type { ChartTable as ChartTableData, TableCell } from './chart-table'

/** Rows shown at most (the CSV export has them all). */
const MAX_ROWS = 2_000

interface ChartTableProps {
  table: ChartTableData
  formatNumber: (value: number) => string
  formatTime: (ms: number) => string
}

/** The data behind the chart, for everyone who cannot read the chart. */
export function ChartTable({
  table,
  formatNumber,
  formatTime
}: ChartTableProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const text = (cell: TableCell): string => {
    if (cell === null) return '–'
    if (typeof cell === 'number') return formatNumber(cell)
    if (typeof cell === 'object') return formatTime(cell.time)
    return cell
  }
  const rows = table.rows.slice(0, MAX_ROWS)
  return (
    <div className="h-full overflow-auto">
      <table className="w-full border-collapse text-ui-sm">
        <caption className="sr-only">{t('table.caption')}</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={index}
                scope="col"
                className="border-b border-border px-3 py-1.5 text-left font-medium text-fg-muted"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="hover:bg-hover">
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={
                    typeof cell === 'number'
                      ? 'border-b border-border px-3 py-1 text-right tabular-nums'
                      : 'border-b border-border px-3 py-1'
                  }
                >
                  {text(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > MAX_ROWS && (
        <p className="px-3 py-2 text-ui-sm text-fg-muted">
          {t('table.truncated', { shown: MAX_ROWS, total: table.rows.length })}
        </p>
      )}
    </div>
  )
}
