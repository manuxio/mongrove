import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { SearchIcon } from '@renderer/components/ui/icons'
import { useSchemaSample } from '../autocomplete/schema-cache'
import { emptyResultHints } from './empty-result-hint'
import { Code, nodePlaceholders, withNodes } from './rich-text'

interface EmptyResultStateProps {
  target: CollectionRef
  /** The filter that returned nothing, as typed. */
  filter: string
  /** The general "no documents" message (duration, case-sensitivity). */
  message: string
  /** Puts this filter in the Query field and runs it. */
  onUseFilter: (filter: string) => void
}

const NAMES = ['field', 'suggestion'] as const

/**
 * "No documents match" with a field-name hint (mockup 14, features/error-states.md): the
 * filter's fields that the sampled documents do not have, with the closest sampled name.
 * The sample is the one of field autocompletion (read once per collection, read here when
 * missing). Nothing changes until the user picks *Use …* or *Clear query*.
 */
export function EmptyResultState({
  target,
  filter,
  message,
  onUseFilter
}: EmptyResultStateProps): React.JSX.Element {
  const { t } = useTranslation('states')
  const { t: tr } = useTranslation('results')
  const { entry, load } = useSchemaSample(target)
  const hasFilter = filter.trim() !== ''

  useEffect(() => {
    if (hasFilter) load()
  }, [hasFilter, load])

  const sample = entry?.status === 'ready' ? entry.sample : null
  const hints = useMemo(
    () => (hasFilter ? emptyResultHints(filter, sample) : []),
    [filter, hasFilter, sample]
  )
  const firstFix = hints.find((hint) => hint.fixedFilter !== null)
  const placeholders = nodePlaceholders(NAMES)

  return (
    <EmptyState
      icon={<SearchIcon />}
      tone="accent"
      title={tr('states.noResultsTitle')}
      message={
        hints.length === 0 ? (
          message
        ) : (
          <>
            {t('noResults.checkFields')}{' '}
            {hints.map((hint) => (
              <span key={hint.field}>
                {withNodes(
                  hint.suggestion
                    ? t('noResults.fieldHint', { ...placeholders, count: sample?.sampled ?? 0 })
                    : t('noResults.fieldUnknown', { ...placeholders, count: sample?.sampled ?? 0 }),
                  {
                    field: <Code>{hint.field}</Code>,
                    suggestion: (
                      <code className="font-mono [overflow-wrap:anywhere] text-accent-text select-text">
                        {hint.suggestion}
                      </code>
                    )
                  }
                )}{' '}
              </span>
            ))}
          </>
        )
      }
    >
      {firstFix?.fixedFilter && firstFix.suggestion && (
        <Button variant="primary" onClick={() => onUseFilter(firstFix.fixedFilter ?? filter)}>
          {t('noResults.use', { field: firstFix.suggestion })}
        </Button>
      )}
      {hasFilter && <Button onClick={() => onUseFilter('')}>{t('noResults.clearQuery')}</Button>}
    </EmptyState>
  )
}
