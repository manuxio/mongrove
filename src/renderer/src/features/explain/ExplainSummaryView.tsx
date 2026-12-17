import { useTranslation } from 'react-i18next'
import type { ExplainSummary } from '@shared/types/query'
import { useFormat } from '@renderer/lib/i18n'
import { AlertIcon } from '../results/icons'

/** Index used, plan stages and totals, above the visual plan or the raw output (§4). */
export function ExplainSummaryView({ summary }: { summary: ExplainSummary }): React.JSX.Element {
  const { t } = useTranslation('results')
  const { formatNumber } = useFormat()
  const items: { label: string; value: string }[] = [
    { label: t('explain.keysExamined'), value: formatNumber(summary.keysExamined) },
    { label: t('explain.docsExamined'), value: formatNumber(summary.docsExamined) },
    { label: t('explain.returned'), value: formatNumber(summary.docsReturned) },
    { label: t('explain.time'), value: t('explain.timeValue', { ms: summary.executionTimeMs }) }
  ]
  // Stage and index names are MongoDB names: shown as they are.
  const plan = summary.stages.join(' → ')

  return (
    <section aria-label={t('explain.summary')} className="flex min-w-0 flex-col gap-2 select-text">
      {summary.isCollectionScan ? (
        <p className="flex items-center gap-2 text-warning">
          <AlertIcon className="shrink-0" />
          <span>{t('explain.collscan')}</span>
        </p>
      ) : (
        summary.indexName && (
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-fg-muted">{t('explain.indexUsed')}</span>
            <code className="rounded bg-accent-subtle px-1.5 py-0.5 font-mono text-accent-text">
              {summary.indexName}
            </code>
          </p>
        )
      )}
      {plan && (
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-fg-muted">{t('explain.plan')}</span>
          <code className="font-mono text-fg">{plan}</code>
        </p>
      )}
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {items.map((item) => (
          <div key={item.label} className="flex items-baseline gap-2">
            <dt className="text-fg-muted">{item.label}</dt>
            <dd className="font-medium text-fg tabular-nums">{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
