import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ShellField } from './ShellField'
import type { QueryFields } from './state'
import type { FieldValidation } from './use-query-controller'

interface QueryFieldsFormProps {
  fields: QueryFields
  validation: FieldValidation
  onChange: (patch: Partial<QueryFields>) => void
}

const EMPTY_DOCUMENT_PLACEHOLDER = '{}'

/** Query / Projection / Sort (shell syntax) and Skip / Limit (PROJECT.md §4, mockup 02). */
export function QueryFieldsForm({
  fields,
  validation,
  onChange
}: QueryFieldsFormProps): React.JSX.Element {
  const { t } = useTranslation('query')
  const id = useId()

  return (
    <div
      role="group"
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
        />
      </div>
      <ShellField
        id={`${id}-projection`}
        label={t('fields.projection')}
        value={fields.projection}
        onChange={(projection) => onChange({ projection })}
        validation={validation.projection}
        placeholder={EMPTY_DOCUMENT_PLACEHOLDER}
      />
      <ShellField
        id={`${id}-sort`}
        label={t('fields.sort')}
        value={fields.sort}
        onChange={(sort) => onChange({ sort })}
        validation={validation.sort}
        placeholder={EMPTY_DOCUMENT_PLACEHOLDER}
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
      <label htmlFor={id} className="pt-2 break-words text-fg-muted">
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`h-9 w-full max-w-48 min-w-0 rounded-md border bg-surface px-2.5 font-mono text-fg placeholder:text-fg-muted focus:border-focus focus:outline-none ${
            error ? 'border-danger' : 'border-border-strong'
          }`}
        />
        {error && (
          <p id={errorId} className="text-ui-sm break-words text-danger">
            {error}
          </p>
        )}
      </div>
    </>
  )
}
