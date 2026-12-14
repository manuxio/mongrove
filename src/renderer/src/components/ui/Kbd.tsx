import type { ReactNode } from 'react'

/** Keyboard shortcut hint, e.g. "Ctrl F". */
export function Kbd({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <kbd className="shrink-0 font-mono text-ui-sm whitespace-nowrap text-fg-muted">{children}</kbd>
  )
}
