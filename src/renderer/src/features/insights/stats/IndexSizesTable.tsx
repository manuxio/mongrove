import { useTranslation } from 'react-i18next'
import type { IndexSize } from '@shared/types/stats'
import { useFormat } from '@renderer/lib/i18n'
import { formatIndexKey } from '../../explorer/index-format'
import { share } from '../schema/schema-model'

const TH = 'px-3 py-2 text-ui-sm font-semibold text-fg-muted'
const TD = 'px-3 py-1.5 align-middle'

/** Indexes of a collection with their size and share of the total index size. */
export function IndexSizesTable({
  indexes,
  total
}: {
  indexes: IndexSize[]
  total: number
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatBytes, formatNumber } = useFormat()
  const percent = (value: number): string =>
    formatNumber(value, { style: 'percent', maximumFractionDigits: 1 })
  return (
    <div className="overflow-x-auto rounded-panel border border-border">
      <table className="w-full border-collapse">
        <thead className="border-b border-border bg-surface-muted">
          <tr>
            <th scope="col" className={`${TH} text-left`}>
              {t('collection.indexes.name')}
            </th>
            <th scope="col" className={`${TH} text-left`}>
              {t('collection.indexes.keys')}
            </th>
            <th scope="col" className={`${TH} text-right`}>
              {t('collection.indexes.size')}
            </th>
            <th scope="col" className={`${TH} w-40 text-left`}>
              {t('collection.indexes.share')}
            </th>
          </tr>
        </thead>
        <tbody>
          {indexes.map((index) => {
            const part = index.size === undefined ? null : share(index.size, total)
            return (
              <tr key={index.name} className="border-b border-border last:border-b-0">
                <td className={`${TD} font-medium break-all select-text`}>{index.name}</td>
                <td className={`${TD} font-mono text-ui-sm break-all select-text`}>
                  {formatIndexKey(index.key)}
                </td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                  {index.size === undefined ? (
                    <span className="text-fg-muted" title={t('collection.indexes.sizeUnknown')}>
                      {t('common.unknown')}
                    </span>
                  ) : (
                    formatBytes(index.size)
                  )}
                </td>
                <td className={TD}>
                  {part !== null && (
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted"
                      >
                        <span
                          className="block h-full rounded-full bg-accent"
                          style={{ width: `${Math.max(part * 100, part > 0 ? 2 : 0)}%` }}
                        />
                      </span>
                      <span className="w-12 text-right text-ui-sm text-fg-muted tabular-nums">
                        {percent(part)}
                      </span>
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
