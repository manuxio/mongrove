import { cx } from './cx'
import { Field } from './Field'
import { ChevronDownIcon } from './icons'
import { fieldClass } from './Input'

export interface SelectOption<T extends string> {
  value: T
  /** Already translated. */
  label: string
  /** Language of the label, when it differs from the interface (language names). */
  lang?: string
}

export interface NativeSelectProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: readonly SelectOption<T>[]
  disabled?: boolean
  id?: string
  ariaLabel?: string
  ariaLabelledBy?: string
  ariaDescribedBy?: string
  /** Width of the control. */
  className?: string
}

/**
 * Native select (keyboard and screen-reader friendly) with the shared field style and a
 * themed chevron instead of the OS arrow.
 */
export function NativeSelect<T extends string>({
  value,
  onChange,
  options,
  disabled = false,
  id,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  className
}: NativeSelectProps<T>): React.JSX.Element {
  return (
    <div className={cx('relative min-w-0', className)}>
      <select
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = options.find((option) => option.value === event.target.value)
          if (next) onChange(next.value)
        }}
        className={fieldClass({ className: 'appearance-none truncate pr-7' })}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} lang={option.lang}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-fg-muted" />
    </div>
  )
}

export interface SelectProps<T extends string> extends Omit<
  NativeSelectProps<T>,
  'ariaLabelledBy' | 'ariaDescribedBy'
> {
  /** Visible label above the control; when absent, pass `ariaLabel`. */
  label?: string
}

/** Select with an optional visible label (through Field). */
export function Select<T extends string>({
  label,
  ariaLabel,
  className,
  id,
  ...props
}: SelectProps<T>): React.JSX.Element {
  if (!label) return <NativeSelect id={id} ariaLabel={ariaLabel} className={className} {...props} />
  return (
    <Field label={label} id={id} className={className}>
      {(ids) => <NativeSelect id={ids.id} {...props} />}
    </Field>
  )
}
