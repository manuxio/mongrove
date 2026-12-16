import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import { formatShellValue } from '@shared/query/shell-format'
import { ID_INDEX_NAME, type IndexDetails } from '@shared/types/indexes'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { useFormat } from '@renderer/lib/i18n'
import { formatIndexKey, indexBadges } from '../explorer/index-format'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const TD = 'px-3 py-2 align-top'

interface IndexesTableProps {
  indexes: IndexDetails[]
  usageAvailable: boolean
  sizeAvailable: boolean
  /** Write actions are shown (the tab is unlocked). */
  editable: boolean
  /** Name of the index being hidden / unhidden, if any. */
  busyName: string | null
  onToggleHidden: (index: IndexDetails) => void
  onDrop: (index: IndexDetails) => void
}

/** The partial filter in shell syntax (shown as the *partial* badge tooltip and below the keys). */
function partialFilterText(index: IndexDetails): string | null {
  if (index.partialFilterExpression === undefined) return null
  return formatShellValue(fromIpc(index.partialFilterExpression))
}

/** Indexes of a collection: name, keys, options, size, usage and (unlocked) actions. */
export function IndexesTable({
  indexes,
  usageAvailable,
  sizeAvailable,
  editable,
  busyName,
  onToggleHidden,
  onDrop
}: IndexesTableProps): React.JSX.Element {
  const { t } = useTranslation('indexes')
  const { formatBytes, formatDateTime } = useFormat()

  return (
    <div className="min-h-0 overflow-auto rounded-panel border border-border">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 border-b border-border bg-surface-muted">
          <tr>
            <th scope="col" className={TH}>
              {t('table.name')}
            </th>
            <th scope="col" className={TH}>
              {t('table.keys')}
            </th>
            <th scope="col" className={TH}>
              {t('table.options')}
            </th>
            <th scope="col" className={`${TH} text-right`}>
              {t('table.size')}
            </th>
            <th scope="col" className={`${TH} text-right`}>
              {t('table.usage')}
            </th>
            {editable && (
              <th scope="col" className={TH}>
                <span className="sr-only">{t('table.actions')}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {indexes.map((index) => {
            const partial = partialFilterText(index)
            const isId = index.name === ID_INDEX_NAME
            return (
              <tr key={index.name} className="border-b border-border last:border-b-0">
                <td className={`${TD} font-medium break-all select-text`}>{index.name}</td>
                <td className={TD}>
                  <div className="flex flex-col gap-1">
                    <span className="font-mono text-ui-sm break-all select-text">
                      {formatIndexKey(index.key)}
                    </span>
                    {partial !== null && (
                      <span className="font-mono text-ui-sm break-all text-fg-muted select-text">
                        {t('table.partialFilter', { filter: partial })}
                      </span>
                    )}
                  </div>
                </td>
                <td className={TD}>
                  <span className="flex flex-wrap gap-1">
                    {indexBadges(index).map((badge) => (
                      <Badge
                        key={badge.key}
                        tone={badge.key === 'hidden' ? 'warning' : 'neutral'}
                        title={badge.key === 'partial' ? (partial ?? undefined) : undefined}
                      >
                        {badge.key === 'ttl'
                          ? t('badge.ttl', { seconds: badge.seconds })
                          : t(`badge.${badge.key}`)}
                      </Badge>
                    ))}
                    {index.building === true && <Badge tone="accent">{t('badge.building')}</Badge>}
                  </span>
                </td>
                <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                  {sizeAvailable && index.size !== undefined ? (
                    formatBytes(index.size)
                  ) : (
                    <span className="text-fg-muted" title={t('table.sizeUnknown')}>
                      {t('table.unknown')}
                    </span>
                  )}
                </td>
                <td className={`${TD} text-right whitespace-nowrap`}>
                  {usageAvailable && index.usage ? (
                    <div className="flex flex-col items-end">
                      <span className="tabular-nums">
                        {t('table.ops', { count: index.usage.ops })}
                      </span>
                      <span className="text-ui-sm text-fg-muted">
                        {t('table.since', { date: formatDateTime(new Date(index.usage.since)) })}
                      </span>
                    </div>
                  ) : (
                    <span className="text-fg-muted" title={t('table.usageUnknown')}>
                      {t('table.unknown')}
                    </span>
                  )}
                </td>
                {editable && (
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    {!isId && (
                      <span className="inline-flex gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyName !== null}
                          onClick={() => onToggleHidden(index)}
                          title={t(index.hidden ? 'actions.unhideTooltip' : 'actions.hideTooltip')}
                        >
                          {t(index.hidden ? 'actions.unhide' : 'actions.hide')}
                        </Button>
                        <Button variant="danger-ghost" size="sm" onClick={() => onDrop(index)}>
                          {t('actions.drop')}
                        </Button>
                      </span>
                    )}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
