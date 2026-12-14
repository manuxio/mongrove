import type { ButtonHTMLAttributes, ReactNode } from 'react'

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Accessible name (already translated); also used as the tooltip. */
  label: string
  children: ReactNode
}

/** Square, borderless button for toolbars. Always has an accessible name. */
export function IconButton({
  label,
  children,
  className = '',
  type = 'button',
  ...props
}: IconButtonProps): React.JSX.Element {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}
