import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldError } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { ShellField } from './ShellField'
import type { QueryFields } from './state'
import type { FieldValidation } from './use-query-controller'
import type { CollectionRef } from '@shared/types/explorer'

interface QueryFieldsFormProps {
  fields: QueryFields
  validation: FieldValidation
  onChange: (patch: Partial<QueryFields>) => void
  /** Collection queried: enables field-name autocompletion. */
  target?: CollectionRef
  /** Next to the Query field: the recent-queries menu (features/query-history.md). */
  queryAddon?: React.ReactNode
  /** Alt+↑ (1, older) / Alt+↓ (-1, newer) through the history; false when nothing further. */
  onHistoryStep?: (direction: 1 | -1) => boolean
}

const EMPTY_DOCUMENT_PLACEHOLDER = '{}'

/** Query / Projection / Sort (shell syntax) and Skip / Limit (PROJECT.md §4, mockup 02). */
export function QueryFieldsForm({
  fields,
  validation,
  onChange,
  target,
  queryAddon,
  onHistoryStep
}: QueryFieldsFormProps): React.JSX.Element {
  const { t } = useTranslation('query')
  const id = useId()

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!onHistoryStep || event.defaultPrevented) return
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    onHistoryStep(event.key === 'ArrowUp' ? 1 : -1)
  }

  return (
    <div
      role="group"
      onKeyDown={onKeyDown}
      aria-label={t('fields.label')}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]"
    >
      <div className="contents lg:[&>div]:col-span-3">
        <ShellField
          id={`${id}-filter`}
          label={t('fields.query')}
          value={fields.filter}
          onChange={(filter) => onChange({ filter })}
          validation={validation.filter}
          placeholder={EMPTY_DOCUMENT_PLACEHOLDER}
          completion={target && { target, kind: 'filter' }}
          addon={queryAddon}
        />
      </div>
      <ShellField
        id={`${id}-projection`}
        label={t('fields.projection')}
        value={fields.projection}
        onChange={(projection) => onChange({ projection })}
        validation={validation.projection}
        placeholder={EMPTY_DOCUMENT_PLACEHOLDER}
        completion={target && { target, kind: 'projection' }}
      />
      <ShellField
        id={`${id}-sort`}
        label={t('fields.sort')}
        value={fields.sort}
        onChange={(sort) => onChange({ sort })}
        validation={validation.sort}
        placeholder={EMPTY_DOCUMENT_PLACEHOLDER}
        completion={target && { target, kind: 'sort' }}
      />
      <NumberField
        id={`${id}-skip`}
        label={t('fields.skip')}
        value={fields.skip}
        placeholder="0"
        error={validation.skipValid ? null : t('fields.invalidNumber')}
        onChange={(skip) => onChange({ skip })}
      />
      <NumberField
        id={`${id}-limit`}
        label={t('fields.limit')}
        value={fields.limit}
        placeholder={t('fields.limitPlaceholder')}
        error={validation.limitValid ? null : t('fields.invalidNumber')}
        onChange={(limit) => onChange({ limit })}
      />
    </div>
  )
}

interface NumberFieldProps {
  id: string
  label: string
  value: string
  placeholder: string
  error: string | null
  onChange: (value: string) => void
}

function NumberField({
  id,
  label,
  value,
  placeholder,
  error,
  onChange
}: NumberFieldProps): React.JSX.Element {
  const errorId = `${id}-error`
  return (
    <>
      <label htmlFor={id} className="pt-1.5 break-words text-fg-muted">
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          mono
        />
        {error && <FieldError id={errorId}>{error}</FieldError>}
      </div>
    </>
  )
}
