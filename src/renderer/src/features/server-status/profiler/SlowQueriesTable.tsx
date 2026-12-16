import { useTranslation } from 'react-i18next'
import { isCollectionScanPlan } from '@shared/indexes/suggest'
import type { SlowQueryEntry } from '@shared/types/server-status'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { useFormat } from '@renderer/lib/i18n'
import { planLabel } from '../current-ops'

const CELL = 'px-3 py-2 align-top'
const HEAD = `${CELL} text-left text-ui-xs font-semibold tracking-wide text-fg-muted uppercase`

/** `system.profile` entries: time, op, namespace, duration, plan, documents examined. */
export function SlowQueriesTable({
  entries,
  onDetails
}: {
  entries: readonly SlowQueryEntry[]
  onDetails: (entry: SlowQueryEntry) => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber, formatDateTime } = useFormat()
  const dash = t('indicators.none')
  const count = (value: number | undefined): string =>
    value === undefined ? dash : formatNumber(value)
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={HEAD}>
              {t('slow.time')}
            </th>
            <th scope="col" className={HEAD}>
              {t('slow.op')}
            </th>
            <th scope="col" className={HEAD}>
              {t('slow.namespace')}
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              {t('slow.duration')}
            </th>
            <th scope="col" className={HEAD}>
              {t('slow.plan')}
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              {t('slow.docsExamined')}
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              {t('slow.keysExamined')}
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              {t('slow.returned')}
            </th>
            <th scope="col" className={`${HEAD} text-right`}>
              {t('slow.actions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, index) => {
            const plan = planLabel(entry.planSummary)
            const collscan = isCollectionScanPlan(entry.planSummary)
            return (
              <tr key={`${entry.ts}-${index}`} className="border-b border-border last:border-b-0">
                <td className={`${CELL} whitespace-nowrap tabular-nums`}>
                  {formatDateTime(Date.parse(entry.ts), {
                    dateStyle: 'short',
                    timeStyle: 'medium'
                  })}
                </td>
                <td className={CELL}>{entry.op}</td>
                <td className={`${CELL} font-mono whitespace-nowrap`}>{entry.ns}</td>
                <td className={`${CELL} text-right whitespace-nowrap tabular-nums`}>
                  {t('slow.ms', { ms: formatNumber(entry.millis) })}
                </td>
                <td className={CELL}>
                  {plan ? (
                    <Badge tone={collscan ? 'danger' : 'neutral'} title={entry.planSummary}>
                      {plan}
                    </Badge>
                  ) : (
                    dash
                  )}
                </td>
                <td className={`${CELL} text-right tabular-nums`}>{count(entry.docsExamined)}</td>
                <td className={`${CELL} text-right tabular-nums`}>{count(entry.keysExamined)}</td>
                <td className={`${CELL} text-right tabular-nums`}>{count(entry.nreturned)}</td>
                <td className={`${CELL} text-right whitespace-nowrap`}>
                  <Button size="sm" variant="ghost" onClick={() => onDetails(entry)}>
                    {collscan ? t('slow.detailsSuggest') : t('slow.details')}
                  </Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
