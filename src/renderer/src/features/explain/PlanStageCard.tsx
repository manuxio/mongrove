import { useTranslation } from 'react-i18next'
import type { ExplainPlanNode } from '@shared/types/explain'
import { Badge } from '@renderer/components/ui/Badge'
import { cx } from '@renderer/components/ui/cx'
import { useFormat } from '@renderer/lib/i18n'

/**
 * One stage of the plan: name, shard / branch / index, statistics, the share of the plan's
 * time spent in it, details (key pattern, bounds, filter…) and its problems. Stage, field and
 * index names are MongoDB names and are shown as they are.
 */
export function PlanStageCard({ node }: { node: ExplainPlanNode }): React.JSX.Element {
  const { t } = useTranslation('results')
  const { formatNumber } = useFormat()
  const metrics: { label: string; value: string }[] = []
  if (node.nReturned !== undefined) {
    metrics.push({ label: t('explain.stage.returned'), value: formatNumber(node.nReturned) })
  }
  if (node.docsExamined !== undefined) {
    metrics.push({ label: t('explain.stage.docsExamined'), value: formatNumber(node.docsExamined) })
  }
  if (node.keysExamined !== undefined) {
    metrics.push({ label: t('explain.stage.keysExamined'), value: formatNumber(node.keysExamined) })
  }
  const hasIssues = node.issues.length > 0

  return (
    <div
      className={cx(
        'flex min-w-0 flex-1 flex-col gap-1.5 rounded-panel border bg-surface px-3 py-2',
        hasIssues ? 'border-warning/60' : 'border-border'
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-fg">{node.stage}</span>
        {node.shard !== undefined && (
          <Badge>{t('explain.stage.shard', { name: node.shard })}</Badge>
        )}
        {node.branch !== undefined && (
          <Badge>{t('explain.stage.branch', { name: node.branch })}</Badge>
        )}
        {node.indexName !== undefined && <Badge tone="accent">{node.indexName}</Badge>}
        {node.issues.map((issue) => (
          <Badge key={issue} tone="warning" title={t(`explain.issueHint.${issue}`)}>
            {t(`explain.issue.${issue}`)}
          </Badge>
        ))}
        {node.timeMs !== undefined && (
          <span className="ml-auto text-ui-sm text-fg-muted tabular-nums">
            {t('explain.stage.timeValue', { ms: node.timeMs })}
          </span>
        )}
      </div>
      {metrics.length > 0 && (
        <dl className="flex flex-wrap gap-x-5 gap-y-0.5 text-ui-sm">
          {metrics.map((metric) => (
            <div key={metric.label} className="flex items-baseline gap-1.5">
              <dt className="text-fg-muted">{metric.label}</dt>
              <dd className="font-medium text-fg tabular-nums">{metric.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {node.timeShare !== undefined && <TimeShare share={node.timeShare} />}
      <StageDetails node={node} />
    </div>
  )
}

function TimeShare({ share }: { share: number }): React.JSX.Element {
  const { t } = useTranslation('results')
  return (
    <div className="flex items-center gap-2" title={t('explain.stage.share', { share })}>
      <div
        aria-hidden="true"
        className="h-1.5 w-40 max-w-full overflow-hidden rounded-full bg-surface-muted"
      >
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.round(share * 1000) / 10}%` }}
        />
      </div>
      <span className="text-ui-xs text-fg-muted tabular-nums">
        {t('explain.stage.shareShort', { share })}
      </span>
    </div>
  )
}

function StageDetails({ node }: { node: ExplainPlanNode }): React.JSX.Element | null {
  const { t } = useTranslation('results')
  const rows: { key: string; label: string; value: string }[] = []
  if (node.keyPattern !== undefined) {
    rows.push({ key: 'keyPattern', label: t('explain.stage.keyPattern'), value: node.keyPattern })
  }
  if (node.indexBounds && node.indexBounds.length > 0) {
    rows.push({
      key: 'bounds',
      label: t('explain.stage.bounds'),
      // One line per field, as in the server's output: `field: [bounds…]`.
      value: node.indexBounds
        .map((bound) => `${bound.field}: ${bound.bounds.join(', ')}`)
        .join('\n')
    })
  }
  if (node.spec !== undefined) {
    rows.push({ key: 'spec', label: t('explain.stage.spec'), value: node.spec })
  }
  for (const detail of node.details) {
    rows.push({ key: `detail:${detail.name}`, label: detail.name, value: detail.value })
  }
  if (node.spills !== undefined && node.spills > 0) {
    rows.push({
      key: 'spills',
      label: '',
      value: t('explain.stage.spills', { count: node.spills })
    })
  }
  if (rows.length === 0) return null
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ui-sm">
      {rows.map((row) => (
        <div key={row.key} className="contents">
          <dt className="text-fg-muted">{row.label}</dt>
          <dd className="font-mono break-words whitespace-pre-line text-fg select-text">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
