import { useId, type ReactNode } from 'react'
import { cx } from './cx'

export interface FieldIds {
  /** Give it to the control as `id`. */
  id: string
  /** Give it to the control as `aria-describedby` (undefined without hint and error). */
  describedBy: string | undefined
  /** Id of the label, for controls that are not labellable (`aria-labelledby`). */
  labelId: string
}

export interface FieldProps {
  /** Already translated. */
  label: string
  hint?: string
  /** Already translated validation message. */
  error?: string
  /** Optional id for the control; generated otherwise. */
  id?: string
  className?: string
  /** Renders the control with the ids that link it to the label, hint and error. */
  children: (ids: FieldIds) => ReactNode
}

/**
 * Label above a control, optional hint and error below (gap 4 px). Every form control in a
 * dialog or settings page goes through it, so labels, hints and errors look the same.
 */
export function Field({
  label,
  hint,
  error,
  id,
  className,
  children
}: FieldProps): React.JSX.Element {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const labelId = `${controlId}-label`
  const hintId = `${controlId}-hint`
  const errorId = `${controlId}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ')

  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <label id={labelId} htmlFor={controlId} className="break-words text-fg-muted">
        {label}
      </label>
      {children({ id: controlId, describedBy: describedBy || undefined, labelId })}
      {hint && <FieldHint id={hintId}>{hint}</FieldHint>}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  )
}

/** Help text under a control. */
export function FieldHint({
  id,
  children
}: {
  id?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <p id={id} className="text-ui-sm break-words text-fg-muted">
      {children}
    </p>
  )
}

/** Validation message under a control. */
export function FieldError({
  id,
  children,
  live = false
}: {
  id?: string
  children: ReactNode
  /** Announce it (role=alert) when it appears while typing. */
  live?: boolean
}): React.JSX.Element {
  return (
    <p id={id} role={live ? 'alert' : undefined} className="text-ui-sm break-words text-danger">
      {children}
    </p>
  )
}
