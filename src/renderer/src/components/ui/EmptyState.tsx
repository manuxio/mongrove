import type { ReactNode } from 'react'

interface EmptyStateProps {
  icon?: ReactNode
  title: string
  message?: string
  /** Optional actions (buttons) below the message. */
  children?: ReactNode
}

/** Centred placeholder for empty panels (see mockup 14-states). */
export function EmptyState({ icon, title, message, children }: EmptyStateProps): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      {icon && (
        <div className="mb-2 flex size-12 items-center justify-center rounded-full bg-surface-muted text-xl text-fg-muted">
          {icon}
        </div>
      )}
      <p className="text-base font-semibold text-fg">{title}</p>
      {message && <p className="max-w-sm text-fg-muted">{message}</p>}
      {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}
