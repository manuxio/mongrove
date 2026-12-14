import { useId } from 'react'

export interface SelectOption<T extends string> {
  value: T
  /** Already translated. */
  label: string
}

export interface SelectProps<T extends string> {
  /** Visible label; when absent, pass `ariaLabel`. */
  label?: string
  ariaLabel?: string
  value: T
  onChange: (value: T) => void
  options: readonly SelectOption<T>[]
  disabled?: boolean
  className?: string
}

/** Native select (keyboard and screen-reader friendly) styled with the theme tokens. */
export function Select<T extends string>({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  disabled = false,
  className = ''
}: SelectProps<T>): React.JSX.Element {
  const id = useId()
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      {label && (
        <label htmlFor={id} className="break-words text-fg-muted">
          {label}
        </label>
      )}
      <select
        id={id}
        aria-label={label ? undefined : ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = options.find((option) => option.value === event.target.value)
          if (next) onChange(next.value)
        }}
        className="h-9 w-full min-w-0 rounded-md border border-border-strong bg-surface px-2 text-fg focus:border-focus focus:outline-none disabled:opacity-60"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
