import type { InputHTMLAttributes, Ref } from 'react'
import { Field } from './Field'
import { Input } from './Input'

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
  className,
  id,
  ref,
  ...props
}: TextFieldProps): React.JSX.Element {
  return (
    <Field label={label} hint={hint} error={error} id={id} className={className}>
      {(ids) => (
        <Input
          ref={ref}
          id={ids.id}
          invalid={!!error}
          aria-describedby={ids.describedBy}
          mono={mono}
          {...props}
        />
      )}
    </Field>
  )
}
