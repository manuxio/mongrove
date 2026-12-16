import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionRef } from '@shared/types/explorer'
import { isPlainObject } from '@shared/bulk/parse-update'
import type { ShellParseResult } from '@shared/types/query'
import { Badge } from '@renderer/components/ui/Badge'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { FieldError, FieldHint } from '@renderer/components/ui/Field'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useFieldCompletion } from '../autocomplete/use-field-completion'
import { useParseErrorText } from '../query/ShellField'
import type { BulkScope } from './bulk-store'
import { codeHeight } from './ExpressionEditor'
import { Section } from './Section'
import type { LiveCount } from './use-live-count'

interface FilterSectionProps {
  step: number
  target: CollectionRef
  filter: string
  onFilterChange: (filter: string) => void
  validation: ShellParseResult
  scope: BulkScope
  /** Number of selected documents (0: no scope switch). */
  selectedCount: number
  onScopeChange: (scope: BulkScope) => void
  count: LiveCount
  disabled: boolean
}

/** Count badge of the Documents step. */
function CountBadge({
  count,
  invalid
}: {
  count: LiveCount
  invalid: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation('bulk')
  if (invalid) return <Badge tone="danger">{t('count.invalid')}</Badge>
  switch (count.status) {
    case 'counting':
      return (
        <span role="status" className="flex items-center gap-1.5 text-ui-sm text-fg-muted">
          <SpinnerIcon className="size-3.5" />
          {t('count.counting')}
        </span>
      )
    case 'done':
      return (
        <span role="status">
          <Badge tone={count.emptyFilter ? 'warning' : count.count === 0 ? 'neutral' : 'accent'}>
            {count.emptyFilter
              ? t('count.all', { count: count.count })
              : t('count.matched', { count: count.count })}
          </Badge>
        </span>
      )
    case 'error':
      return (
        <span title={count.message ?? undefined}>
          <Badge tone="danger">{t('count.failed')}</Badge>
        </span>
      )
    default:
      return null
  }
}

/** Step 1: which documents (features/bulk-changes.md, "1 · Documents"). */
export function FilterSection({
  step,
  target,
  filter,
  onFilterChange,
  validation,
  scope,
  selectedCount,
  onScopeChange,
  count,
  disabled
}: FilterSectionProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const ref = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const errorText = useParseErrorText()(validation)
  const suggest = useFieldCompletion({
    target,
    kind: 'filter',
    value: filter,
    onChange: onFilterChange,
    textareaRef: ref
  })
  const describedBy = [`${id}-hint`, errorText ? `${id}-error` : null, suggest.warningsId]
    .filter(Boolean)
    .join(' ')
  const emptyFilter =
    validation.ok && isPlainObject(validation.value) && Object.keys(validation.value).length === 0

  return (
    <Section
      step={step}
      title={t('section.documents')}
      aside={<CountBadge count={count} invalid={!validation.ok} />}
    >
      {selectedCount > 0 && (
        <SegmentedControl<BulkScope>
          ariaLabel={t('filter.scopeLabel')}
          size="sm"
          value={scope}
          onChange={onScopeChange}
          disabled={disabled}
          options={[
            { value: 'filter', label: t('filter.scopeFilter') },
            { value: 'selection', label: t('filter.scopeSelection', { count: selectedCount }) }
          ]}
        />
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-fg-muted">
          {t('filter.label')}
        </label>
        <div style={{ height: codeHeight(filter, 2, 10) }}>
          <CodeEditor
            ref={ref}
            id={id}
            value={filter}
            onChange={onFilterChange}
            language="shell"
            softWrap
            readOnly={disabled}
            invalid={!!errorText}
            placeholder={t('filter.placeholder')}
            aria-describedby={describedBy || undefined}
            onKeyDown={suggest.onKeyDown}
            onInput={suggest.onInput}
            onSelect={suggest.onSelect}
            onFocus={suggest.onFocus}
            onBlur={suggest.onBlur}
            {...suggest.ariaProps}
            className="h-full w-full"
          />
        </div>
        {suggest.popup}
        {errorText && (
          <FieldError id={`${id}-error`} live>
            {errorText}
          </FieldError>
        )}
        {suggest.warnings}
        <FieldHint id={`${id}-hint`}>{t('filter.hint')}</FieldHint>
      </div>
      {emptyFilter && (
        <InlineStatus tone="warning" role="alert" className="font-semibold">
          {t('filter.empty')}
        </InlineStatus>
      )}
    </Section>
  )
}
