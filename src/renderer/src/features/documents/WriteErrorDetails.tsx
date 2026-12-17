/**
 * What the server said about a refused write (features/error-states.md, "Write errors"):
 * the unique index and the duplicated value, or the validation rules that failed with the
 * whole `errInfo` behind *Full details*. Server texts (operators, reasons) stay as they are.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  summarizeWriteError,
  type ValidationFailure,
  type WriteErrorSummary
} from '@shared/documents/write-error-summary'
import type { WriteErrorDetails as Details } from '@shared/types/write-errors'
import { cx } from '@renderer/components/ui/cx'
import { Code, nodePlaceholders, withNodes } from '../states/rich-text'

/** Failed rules shown before the list scrolls. */
const SCROLL_AFTER = 6

function useListFormat(): (items: readonly string[]) => string {
  const { i18n } = useTranslation()
  return useCallback(
    (items) => new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(items),
    [i18n.language]
  )
}

/** One failed rule as plain text: `age · minimum · comparison failed · value -1`. */
export function useValidationFailureText(): (failure: ValidationFailure) => string {
  const { t } = useTranslation('errors')
  const list = useListFormat()
  return useCallback(
    (failure) =>
      [
        failure.path || t('writeDetails.document'),
        failure.operator,
        failure.specifiedAs,
        failure.reason,
        failure.missing ? t('writeDetails.missing', { fields: list(failure.missing) }) : null,
        failure.notAllowed
          ? t('writeDetails.notAllowed', { fields: list(failure.notAllowed) })
          : null,
        failure.value !== undefined ? t('writeDetails.value', { value: failure.value }) : null
      ]
        .filter((part): part is string => typeof part === 'string' && part !== '')
        .join(' · '),
    [t, list]
  )
}

/**
 * The details as one plain-text line (tooltips of the results, lists): the index and value
 * of a duplicate key, or the first failed rules. Empty when there is nothing to add.
 */
export function useWriteErrorText(): (details: Details | undefined) => string {
  const { t } = useTranslation('errors')
  const failureText = useValidationFailureText()
  return useCallback(
    (details) => {
      const summary = summarizeWriteError(details)
      if (!summary) return ''
      const parts: string[] = []
      if (summary.indexName !== undefined) parts.push(duplicateText(t, summary))
      if (summary.failures.length > 0) {
        parts.push(
          t('writeDetails.rulesTitle'),
          summary.failures.map(failureText).join('; ') +
            (summary.moreFailures > 0
              ? `; ${t('writeDetails.more', { count: summary.moreFailures })}`
              : '')
        )
      }
      return parts.join(' ')
    },
    [t, failureText]
  )
}

type T = ReturnType<typeof useTranslation<'errors'>>['t']

function duplicateText(t: T, summary: WriteErrorSummary): string {
  return summary.keyValue !== undefined
    ? t('writeDetails.duplicateKey', { index: summary.indexName, key: summary.keyValue })
    : t('writeDetails.duplicateKeyNoValue', { index: summary.indexName })
}

export interface WriteErrorDetailsProps {
  details: Details | undefined
  className?: string
}

/** The details under an error message; renders nothing when there are none. */
export function WriteErrorDetails({
  details,
  className
}: WriteErrorDetailsProps): React.JSX.Element | null {
  const { t } = useTranslation('errors')
  const failureText = useValidationFailureText()
  const summary = useMemo(() => summarizeWriteError(details), [details])
  if (!summary) return null
  const marks = nodePlaceholders(['index', 'key'] as const)
  return (
    <div className={cx('flex min-w-0 flex-col gap-1 text-ui-sm select-text', className)}>
      {summary.indexName !== undefined && (
        <p className="break-words">
          {withNodes(
            summary.keyValue !== undefined
              ? t('writeDetails.duplicateKey', marks)
              : t('writeDetails.duplicateKeyNoValue', marks),
            {
              index: <Code>{summary.indexName}</Code>,
              key: <Code>{summary.keyValue}</Code>
            }
          )}
        </p>
      )}
      {summary.failures.length > 0 && (
        <>
          <p>{t('writeDetails.rulesTitle')}</p>
          <ul
            className={cx(
              'flex list-disc flex-col gap-0.5 pl-5',
              // A long list scrolls; a short one never shows a scroll bar.
              summary.failures.length > SCROLL_AFTER && 'max-h-32 overflow-y-auto'
            )}
          >
            {summary.failures.map((failure, index) => (
              <li key={index} className="font-mono text-[length:var(--text-code)] break-words">
                {failureText(failure)}
              </li>
            ))}
            {summary.moreFailures > 0 && (
              <li className="text-fg-muted">
                {t('writeDetails.more', { count: summary.moreFailures })}
              </li>
            )}
          </ul>
        </>
      )}
      {summary.errInfo !== undefined && (
        <details className="min-w-0">
          <summary className="cursor-pointer text-fg-muted hover:text-fg">
            {t('writeDetails.fullDetails')}
          </summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded-chip border border-border bg-surface-muted p-2 font-mono text-[length:var(--text-code)] whitespace-pre-wrap select-text">
            {summary.errInfo}
          </pre>
        </details>
      )}
    </div>
  )
}
