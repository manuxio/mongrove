import type { ReactNode } from 'react'
import { cx } from './cx'
import { AlertIcon, CheckIcon, InfoIcon, SpinnerIcon } from './icons'

export type InlineStatusTone = 'neutral' | 'busy' | 'success' | 'danger' | 'warning'

const TONES: Record<InlineStatusTone, { text: string; icon: ReactNode }> = {
  neutral: { text: 'text-fg-muted', icon: <InfoIcon /> },
  busy: { text: 'text-fg-muted', icon: <SpinnerIcon /> },
  success: { text: 'text-success', icon: <CheckIcon /> },
  danger: { text: 'text-danger', icon: <AlertIcon /> },
  warning: { text: 'text-warning', icon: <AlertIcon /> }
}

export interface InlineStatusProps {
  tone: InlineStatusTone
  children: ReactNode
  /** `alert` for errors that appear after an action; `status` for live progress. */
  role?: 'alert' | 'status'
  className?: string
}

/**
 * One line of feedback next to the control that caused it: icon + text (spinner while
 * busy). Used for test results, connection errors and form-level errors. The text is
 * selectable so errors can be copied.
 */
export function InlineStatus({
  tone,
  children,
  role,
  className
}: InlineStatusProps): React.JSX.Element {
  const { text, icon } = TONES[tone]
  return (
    <p
      role={role}
      className={cx('flex min-w-0 items-start gap-1.5 break-words select-text', text, className)}
    >
      <span aria-hidden="true" className="mt-0.5 flex shrink-0 [&_svg]:size-3.5">
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  )
}
