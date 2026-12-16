import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CurrentOpEntry, CurrentOpResponse } from '@shared/types/server-status'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useFormat } from '@renderer/lib/i18n'
import { CurrentOpsFilters } from './CurrentOpsFilters'
import { filterOps, opTypes, planLabel, planTone, type CurrentOpsFilter } from './current-ops'
import { KillOpDialog } from './KillOpDialog'
import { OpDetailsDialog } from './OpDetailsDialog'
import { StatusErrorLine } from './StatusErrorState'
import type { Polled } from './use-server-status'

const CELL = 'px-3 py-2 align-top'
const HEAD = `${CELL} text-left text-ui-xs font-semibold tracking-wide text-fg-muted uppercase`

export interface CurrentOpsPanelProps {
  connectionId: string
  ops: Polled<CurrentOpResponse>
  filter: CurrentOpsFilter
  onFilterChange: (filter: CurrentOpsFilter) => void
  /** When set, the "include idle and system" switch is shown. */
  includeIdle?: { value: boolean; onChange: (value: boolean) => void }
  /** Kill is locked (tab lock or read-only access); the reason is the tooltip. */
  killLocked: boolean
  killLockedReason: string
  /** Creating a suggested index is locked. */
  createLocked: boolean
  typedConfirmation: boolean
  /** After a kill: refresh the list. */
  onKilled: () => void
  /** Panel title (defaults to "Current operations"). */
  title?: string
}

/**
 * Current operations (`$currentOp`, PROJECT.md §12): op id, type, namespace, running
 * time, plan, client and user; filters; details; Kill with confirmation (`killOp`).
 */
export function CurrentOpsPanel(props: CurrentOpsPanelProps): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber } = useFormat()
  const [details, setDetails] = useState<CurrentOpEntry | null>(null)
  const [killing, setKilling] = useState<CurrentOpEntry | null>(null)
  const all = useMemo(() => props.ops.data?.ops ?? [], [props.ops.data])
  const shown = useMemo(() => filterOps(all, props.filter), [all, props.filter])
  const types = useMemo(() => opTypes(all), [all])
  const dash = t('indicators.none')

  return (
    <section
      aria-label={props.title ?? t('ops.title')}
      className="flex min-w-0 flex-col gap-2 rounded-panel border border-border bg-surface py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4">
        <h3 className="font-semibold text-fg">{props.title ?? t('ops.title')}</h3>
        {props.ops.data && (
          <span className="text-ui-sm text-fg-muted">
            {t('ops.count', { shown: shown.length, total: all.length })}
          </span>
        )}
      </div>
      <div className="px-4">
        <CurrentOpsFilters
          filter={props.filter}
          onChange={props.onFilterChange}
          types={types}
          includeIdle={props.includeIdle}
        />
      </div>
      {props.ops.error && (
        <div className="px-4">
          <StatusErrorLine error={props.ops.error} />
        </div>
      )}
      {props.ops.data?.allUsers === false && (
        <div className="px-4">
          <InlineStatus tone="neutral">{t('ops.ownOnly')}</InlineStatus>
        </div>
      )}
      {props.ops.data === null && !props.ops.error ? (
        <p className="px-4 text-fg-muted">{t('ops.loading')}</p>
      ) : shown.length === 0 ? (
        <p className="px-4 text-fg-muted">{all.length === 0 ? t('ops.empty') : t('ops.noMatch')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={HEAD}>
                  {t('ops.opid')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('ops.type')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('ops.namespace')}
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  {t('ops.running')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('ops.plan')}
                </th>
                <th scope="col" className={HEAD}>
                  {t('ops.client')}
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  {t('ops.action')}
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((op) => {
                const plan = planLabel(op.planSummary)
                const slow = (op.secsRunning ?? 0) >= 10
                return (
                  <tr key={op.opidText} className="border-b border-border last:border-b-0">
                    <td className={`${CELL} font-mono`}>{op.opidText}</td>
                    <td className={CELL}>{op.type || dash}</td>
                    <td className={`${CELL} font-mono break-all`}>{op.ns || dash}</td>
                    <td
                      className={`${CELL} text-right whitespace-nowrap tabular-nums ${slow ? 'text-danger' : ''}`}
                    >
                      {op.secsRunning === undefined
                        ? dash
                        : t('ops.seconds', {
                            seconds: formatNumber(op.secsRunning, { maximumFractionDigits: 1 })
                          })}
                    </td>
                    <td className={CELL}>
                      {plan ? (
                        <Badge tone={planTone(op.planSummary)} title={op.planSummary}>
                          {plan}
                        </Badge>
                      ) : (
                        dash
                      )}
                    </td>
                    <td className={`${CELL} font-mono text-ui-sm break-all text-fg-muted`}>
                      {[op.client, op.appName, op.user].filter(Boolean).join(' · ') || dash}
                    </td>
                    <td className={`${CELL} text-right whitespace-nowrap`}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDetails(op)}
                        aria-label={t('ops.detailsOf', { opid: op.opidText })}
                      >
                        {t('ops.details')}
                      </Button>
                      <span
                        className="inline-flex"
                        title={props.killLocked ? props.killLockedReason : undefined}
                      >
                        <Button
                          size="sm"
                          variant="danger-ghost"
                          onClick={() => setKilling(op)}
                          disabled={props.killLocked || op.killPending === true}
                          aria-label={t('ops.killOf', { opid: op.opidText })}
                        >
                          {op.killPending ? t('ops.killPending') : t('ops.kill')}
                        </Button>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <OpDetailsDialog
        op={details}
        connectionId={props.connectionId}
        createLocked={props.createLocked}
        onClose={() => setDetails(null)}
      />
      <KillOpDialog
        op={killing}
        connectionId={props.connectionId}
        typedConfirmation={props.typedConfirmation}
        onClose={() => setKilling(null)}
        onKilled={props.onKilled}
      />
    </section>
  )
}
