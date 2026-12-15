import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cx } from './cx'

export type IconButtonSize = 'xs' | 'sm' | 'md'

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Accessible name (already translated); also used as the tooltip. */
  label: string
  children: ReactNode
  /** xs 20 px (inside tabs and chips), sm 28 px (dense toolbars), md 32 px (default). */
  size?: IconButtonSize
}

const SIZES: Record<IconButtonSize, string> = {
  xs: 'size-control-xs rounded-chip [&_svg]:size-3',
  sm: 'size-control-sm rounded-control [&_svg]:size-3.5',
  md: 'size-control rounded-control [&_svg]:size-4'
}

/** Square, borderless button for toolbars. Always has an accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, children, size = 'md', className, type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center text-fg-muted transition-colors enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-40 data-[state=open]:bg-hover data-[state=open]:text-fg',
        SIZES[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
})
