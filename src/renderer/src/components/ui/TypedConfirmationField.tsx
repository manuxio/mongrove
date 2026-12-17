import { useId, type InputHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from './Input'

export interface TypedConfirmationFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'children'
> {
  /** The exact text to type (a database, collection or connection name): data, not translated. */
  expected: string
  value: string
  onChange: (value: string) => void
}

/**
 * Typed confirmation of a destructive operation (ui-consistency.md): the translated
 * instruction, then the text to type in a code-styled chip that can be selected, then the
 * field. The chip is outside the sentence, so a name that looks like words is never read as
 * part of it; the field is named by both.
 */
export function TypedConfirmationField({
  expected,
  value,
  onChange,
  id,
  ...props
}: TypedConfirmationFieldProps): React.JSX.Element {
  const { t } = useTranslation('ui')
  const generatedId = useId()
  const inputId = id ?? generatedId
  const labelId = `${inputId}-label`
  const valueId = `${inputId}-value`
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <label id={labelId} htmlFor={inputId} className="break-words text-fg-muted">
          {t('confirm.typeLabel')}
        </label>
        <code
          id={valueId}
          className="min-w-0 rounded-chip border border-border bg-surface-muted px-1.5 font-mono text-code break-all whitespace-pre-wrap text-fg select-text"
        >
          {expected}
        </code>
      </div>
      <Input
        id={inputId}
        aria-labelledby={`${labelId} ${valueId}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        mono
        {...props}
      />
    </div>
  )
}
