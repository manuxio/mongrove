import { useId, type InputHTMLAttributes, type Ref } from 'react'

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Already translated. */
  label: string
  hint?: string
  /** Already translated validation message; marks the field invalid. */
  error?: string
  /** Monospaced value (hosts, paths, URIs). */
  mono?: boolean
  ref?: Ref<HTMLInputElement>
}

/** Labelled text input with optional hint and error message. */
export function TextField({
  label,
  hint,
  error,
  mono = false,
  className = '',
  id,
  ref,
  ...props
}: TextFieldProps): React.JSX.Element {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ')

  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={inputId} className="break-words text-fg-muted">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`h-9 w-full min-w-0 rounded-md border bg-surface px-2.5 text-fg placeholder:text-fg-muted focus:border-focus focus:outline-none disabled:opacity-60 ${error ? 'border-danger' : 'border-border-strong'} ${mono ? 'font-mono' : ''}`}
        {...props}
      />
      {hint && (
        <p id={hintId} className="text-ui-sm break-words text-fg-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-ui-sm break-words text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
