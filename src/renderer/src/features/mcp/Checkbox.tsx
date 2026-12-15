import { useId } from 'react'
import { cx } from '@renderer/components/ui/cx'

/** A native checkbox with a label (lists of databases and connections, "Trust for 10 min"). */
export function Checkbox({
  checked,
  onChange,
  label,
  mono = false,
  disabled = false,
  className
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Already translated, or data (database names). */
  label: string
  mono?: boolean
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  const id = useId()
  return (
    <div className={cx('flex min-h-control-sm items-center gap-2', className)}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 shrink-0 accent-accent disabled:opacity-40"
      />
      <label
        htmlFor={id}
        className={cx('min-w-0 truncate text-fg', mono && 'font-mono', disabled && 'opacity-40')}
      >
        {label}
      </label>
    </div>
  )
}
