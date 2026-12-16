import type { ReactNode } from 'react'
import { cx } from './cx'

export type EmptyStateTone = 'neutral' | 'accent' | 'warning' | 'danger'

const TONES: Record<EmptyStateTone, string> = {
  neutral: 'bg-surface-muted text-fg-muted',
  accent: 'bg-accent-subtle text-accent-text',
  warning: 'bg-warning/15 text-warning',
  danger: 'bg-danger/15 text-danger'
}

interface EmptyStateProps {
  /** Always give one: every state has an icon (mockup 14). */
  icon: ReactNode
  /**
   * neutral: nothing yet / stopped / not allowed; accent: running or a result; warning:
   * connection lost (it may come back); danger: failed.
   */
  tone?: EmptyStateTone
  title: string
  message?: ReactNode
  /** Optional details (CodeBlock) and actions (buttons) below the message. */
  children?: ReactNode
}

/** Centred placeholder for empty, running and failed panels (see mockup 14-states). */
export function EmptyState({
  icon,
  tone = 'neutral',
  title,
  message,
  children
}: EmptyStateProps): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <div
        className={cx(
          'mb-2 flex size-12 items-center justify-center rounded-full [&_svg]:size-5',
          TONES[tone]
        )}
      >
        {icon}
      </div>
      <p className="text-title font-semibold text-fg">{title}</p>
      {message && <p className="max-w-sm text-fg-muted">{message}</p>}
      {children && (
        <div className="mt-2 flex max-w-xl flex-wrap justify-center gap-2">{children}</div>
      )}
    </div>
  )
}
