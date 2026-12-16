import type { ReactNode } from 'react'
import { cx } from './cx'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-muted text-fg-muted ring-border',
  accent: 'bg-accent-subtle text-accent-text ring-accent/30',
  success: 'bg-success/15 text-success ring-success/30',
  warning: 'bg-warning/15 text-warning ring-warning/30',
  danger: 'bg-danger/15 text-danger ring-danger/30'
}

export interface BadgeProps {
  tone?: BadgeTone
  /** Environment labels (PROD / TEST / DEV): uppercase and bold. */
  strong?: boolean
  title?: string
  children: ReactNode
}

/**
 * Small label next to a name: environment, connection type, index options. One height
 * (18 px), one radius, one text size everywhere; the inset ring keeps it readable on tinted
 * chrome. Never shrinks: put it after the text that may be truncated.
 */
export function Badge({
  tone = 'neutral',
  strong = false,
  title,
  children
}: BadgeProps): React.JSX.Element {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex h-badge shrink-0 items-center rounded-chip px-1.5 text-ui-xs whitespace-nowrap ring-1 ring-inset',
        strong ? 'font-bold tracking-wide uppercase' : 'font-medium',
        TONES[tone]
      )}
    >
      {children}
    </span>
  )
}

export type StatusDotState = 'connected' | 'connecting' | 'lost' | 'error' | 'disconnected'

const DOTS: Record<StatusDotState, string> = {
  connected: 'bg-success',
  connecting: 'bg-warning animate-pulse',
  /** Connected, but no server answers (features/error-states.md). */
  lost: 'bg-warning',
  error: 'bg-danger',
  disconnected: 'bg-fg-muted/60'
}

/**
 * Round dot = connection STATE (green connected, amber connecting or lost, red error, grey
 * closed).
 * Always with an accessible name.
 */
export function StatusDot({
  state,
  label
}: {
  state: StatusDotState
  /** Already translated state name. */
  label: string
}): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cx('size-2 shrink-0 rounded-full', DOTS[state])}
    />
  )
}

/** Small square = the connection's COLOUR (decorative; never a state). */
export function ColorSwatch({ color }: { color: string | null | undefined }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: color ?? undefined }}
      className={cx('size-2.5 shrink-0 rounded-[3px]', !color && 'ring-1 ring-border ring-inset')}
    />
  )
}
