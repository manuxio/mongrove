import type { ReactNode } from 'react'
import { cx } from './cx'

/**
 * Horizontal bar of controls (role=toolbar): 40 px tall, 8 px side padding, 12 px between
 * groups. Put related controls in a ToolbarGroup (4 px apart) and push the rest to the right
 * with ToolbarSpacer.
 */
export function Toolbar({
  label,
  children,
  bordered = false,
  className
}: {
  /** Accessible name (already translated). */
  label: string
  children: ReactNode
  /** Bottom border, for bars on top of a panel. */
  bordered?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <div
      role="toolbar"
      aria-label={label}
      className={cx(
        'flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1',
        bordered && 'border-b border-border',
        className
      )}
    >
      {children}
    </div>
  )
}

/** Controls that belong together inside a Toolbar. */
export function ToolbarGroup({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return <div className={cx('flex min-w-0 items-center gap-1', className)}>{children}</div>
}

/** Pushes the following groups to the right end of the Toolbar. */
export function ToolbarSpacer(): React.JSX.Element {
  return <div aria-hidden="true" className="ml-auto" />
}
