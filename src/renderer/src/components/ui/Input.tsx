import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from 'react'
import { cx } from './cx'

/**
 * Class of every text input, textarea and select: the `.mg-field` rule in app/styles.css
 * (height, border, focus ring; `aria-invalid` stays red while focused).
 */
export function fieldClass({
  mono = false,
  className
}: { mono?: boolean; className?: string } = {}): string {
  return cx('mg-field', mono && 'font-mono', className)
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Monospaced value (hosts, paths, URIs, numbers in queries). */
  mono?: boolean
  /** Marks the field invalid (sets aria-invalid). */
  invalid?: boolean
  ref?: Ref<HTMLInputElement>
}

/** Text input with the shared field style. */
export function Input({ mono, invalid, className, ref, ...props }: InputProps): React.JSX.Element {
  return (
    <input
      ref={ref}
      aria-invalid={invalid ? true : undefined}
      className={fieldClass({ mono, className })}
      {...props}
    />
  )
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean
  invalid?: boolean
  ref?: Ref<HTMLTextAreaElement>
}

/** Multi-line input with the shared field style. */
export function Textarea({
  mono,
  invalid,
  className,
  ref,
  ...props
}: TextareaProps): React.JSX.Element {
  return (
    <textarea
      ref={ref}
      aria-invalid={invalid ? true : undefined}
      className={fieldClass({ mono, className })}
      {...props}
    />
  )
}
