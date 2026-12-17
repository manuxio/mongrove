import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExplainPlan, ExplainPlanNode } from '@shared/types/explain'
import { Badge } from '@renderer/components/ui/Badge'
import { ChevronDownIcon, ChevronRightIcon } from '@renderer/components/ui/icons'
import { AlertIcon } from '../results/icons'
import { PlanTree } from './PlanTree'

/**
 * The visual plan: engine and problems found, the winning plan as a tree of stage cards and
 * the rejected plans, collapsed (features/visual-explain.md).
 */
export function ExplainPlanView({ plan }: { plan: ExplainPlan }): React.JSX.Element {
  const { t } = useTranslation('results')
  if (!plan.root) {
    return <p className="p-3 text-fg-muted">{t('explain.noPlan')}</p>
  }
  return (
    <div className="flex flex-col gap-4 p-3">
      <section aria-label={t('explain.planTree')} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-fg">{t('explain.planTree')}</h3>
          <Badge>{t(`explain.engine.${plan.engine}`)}</Badge>
          {plan.sharded && <Badge>{t('explain.sharded')}</Badge>}
        </div>
        <PlanIssues plan={plan} />
        <p className="text-ui-sm text-fg-muted">{t('explain.planOrder')}</p>
        <PlanTree root={plan.root} ariaLabel={t('explain.planTree')} />
      </section>
      {plan.rejectedPlans.length > 0 && (
        <RejectedPlans plans={plan.rejectedPlans} withStats={plan.rejectedPlansHaveStats} />
      )}
    </div>
  )
}

function PlanIssues({ plan }: { plan: ExplainPlan }): React.JSX.Element {
  const { t } = useTranslation('results')
  if (plan.issues.length === 0) {
    return <p className="text-ui-sm text-success">{t('explain.noIssues')}</p>
  }
  return (
    <div className="flex flex-col gap-1 rounded-panel border border-warning/40 bg-warning/10 px-3 py-2">
      <p className="flex items-center gap-2 font-medium text-warning">
        <AlertIcon className="shrink-0" />
        <span>{t('explain.issuesFound', { count: plan.issues.length })}</span>
      </p>
      <ul className="flex flex-col gap-0.5 pl-6 text-ui-sm">
        {plan.issues.map((issue) => (
          <li key={issue}>
            <span className="font-medium text-fg">{t(`explain.issue.${issue}`)}</span>
            <span className="ml-2 text-fg-muted">{t(`explain.issueHint.${issue}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function RejectedPlans({
  plans,
  withStats
}: {
  plans: ExplainPlanNode[]
  withStats: boolean
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const [open, setOpen] = useState(false)
  const contentId = useId()
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1 rounded-control px-1 font-semibold text-fg hover:bg-hover"
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {t('explain.rejected', { count: plans.length })}
        </button>
        {!withStats && (
          <span className="text-ui-sm text-fg-muted">{t('explain.rejectedNoStats')}</span>
        )}
      </div>
      {open && (
        <div id={contentId} className="flex flex-col gap-4">
          {plans.map((root, index) => {
            const title =
              root.shard !== undefined
                ? t('explain.rejectedShard', { index: index + 1, name: root.shard })
                : t('explain.rejectedPlan', { index: index + 1 })
            return (
              <div key={root.id} className="flex flex-col gap-2">
                <h4 className="text-ui-sm font-semibold text-fg-muted">{title}</h4>
                <PlanTree root={root} ariaLabel={title} />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
