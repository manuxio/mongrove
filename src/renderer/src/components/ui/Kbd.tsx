import type { ReactNode } from 'react'
import { cx } from './cx'

/**
 * Keyboard shortcut hint, e.g. "Ctrl F". `muted` on normal surfaces; `inherit` inside a
 * coloured control (the Run button), where it takes the control's text colour.
 */
export function Kbd({
  children,
  tone = 'muted'
}: {
  children: ReactNode
  tone?: 'muted' | 'inherit'
}): React.JSX.Element {
  return (
    <kbd
      className={cx(
        'inline-flex h-4.5 shrink-0 items-center rounded-chip border px-1 font-sans text-ui-xs font-medium whitespace-nowrap',
        tone === 'muted'
          ? 'border-border bg-surface-muted text-fg-muted'
          : 'border-current/40 opacity-90'
      )}
    >
      {children}
    </kbd>
  )
}
