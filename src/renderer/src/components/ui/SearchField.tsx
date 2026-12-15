import type { InputHTMLAttributes, ReactNode, Ref } from 'react'
import { SearchIcon } from './icons'

export interface SearchFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'aria-label'
> {
  /** Accessible name (already translated). */
  label: string
  /** Shortcut hint shown on the right (a Kbd). */
  shortcut?: ReactNode
  ref?: Ref<HTMLInputElement>
}

/** Search input with a magnifier and an optional shortcut hint (sidebar, connection manager). */
export function SearchField({
  label,
  shortcut,
  ref,
  ...props
}: SearchFieldProps): React.JSX.Element {
  return (
    <label className="mg-field flex items-center gap-2">
      <SearchIcon className="size-3.5 shrink-0 text-fg-muted" />
      <input
        ref={ref}
        type="search"
        aria-label={label}
        className="h-full min-w-0 flex-1 bg-transparent text-fg placeholder:text-fg-muted focus:outline-none"
        {...props}
      />
      {shortcut}
    </label>
  )
}
