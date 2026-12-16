import type { ReactNode } from 'react'
import { cx } from '@renderer/components/ui/cx'

/** Toggle chip of the history filters (mockup 11): pressed chips use the selection colour. */
export function FilterChip({
  pressed,
  onClick,
  children
}: {
  pressed: boolean
  onClick: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'inline-flex min-h-control-sm shrink-0 items-center rounded-full border px-3 text-ui-sm whitespace-nowrap transition-colors',
        pressed
          ? 'border-accent/40 bg-accent-subtle font-medium text-fg'
          : 'border-border-strong text-fg-muted hover:bg-hover hover:text-fg'
      )}
    >
      {children}
    </button>
  )
}
