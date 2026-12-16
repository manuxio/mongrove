/**
 * Texts of the change builder's problems (features/bulk-changes.md): the code is a full
 * i18n key (`bulk:builder.errors.*`, `documentEditor:invalid.*`, `errors:query.*`); parse
 * errors add their position.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { BuilderIssue, IssuePart } from '@shared/bulk/builder'

export function useIssueText(): (issue: BuilderIssue) => string {
  const { t } = useTranslation(['bulk', 'query'])
  return useCallback(
    (issue: BuilderIssue) => {
      const message = t(issue.code, issue.values ?? {})
      if (!issue.position) return message
      return t('query:fields.errorWithPosition', {
        message,
        position: t('query:fields.position', issue.position)
      })
    },
    [t]
  )
}

/** The issue of a part (and list index) of a row, if any. */
export function issueAt(
  issues: readonly BuilderIssue[],
  part: IssuePart,
  index?: number
): BuilderIssue | undefined {
  return issues.find(
    (issue) => issue.part === part && (index === undefined || issue.index === index)
  )
}
