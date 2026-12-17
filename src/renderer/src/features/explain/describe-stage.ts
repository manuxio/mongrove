import type { TFunction } from 'i18next'
import type { ExplainPlanNode } from '@shared/types/explain'

/**
 * Text equivalent of a stage card for assistive technologies: stage, shard / branch, index,
 * statistics, time and problems, as one sentence in the interface language.
 */
export function describeStage(
  node: ExplainPlanNode,
  t: TFunction<'results'>,
  locale: string,
  formatNumber: (value: number) => string
): string {
  const metric = (label: string, value: string): string =>
    t('explain.stage.metric', { label, value })
  const parts: string[] = [node.stage]
  if (node.shard !== undefined) parts.push(t('explain.stage.shard', { name: node.shard }))
  if (node.branch !== undefined) parts.push(t('explain.stage.branch', { name: node.branch }))
  if (node.indexName !== undefined) parts.push(metric(t('explain.stage.index'), node.indexName))
  if (node.nReturned !== undefined) {
    parts.push(metric(t('explain.stage.returned'), formatNumber(node.nReturned)))
  }
  if (node.docsExamined !== undefined) {
    parts.push(metric(t('explain.stage.docsExamined'), formatNumber(node.docsExamined)))
  }
  if (node.keysExamined !== undefined) {
    parts.push(metric(t('explain.stage.keysExamined'), formatNumber(node.keysExamined)))
  }
  if (node.timeMs !== undefined) {
    parts.push(metric(t('explain.stage.time'), t('explain.stage.timeValue', { ms: node.timeMs })))
  }
  if (node.timeShare !== undefined) parts.push(t('explain.stage.share', { share: node.timeShare }))
  if (node.issues.length > 0) {
    const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(
      node.issues.map((issue) => t(`explain.issue.${issue}`))
    )
    parts.push(t('explain.stage.issues', { list }))
  }
  return new Intl.ListFormat(locale, { type: 'unit', style: 'short' }).format(parts)
}
