import { cx } from '@renderer/components/ui/cx'

/** A thin progress bar; `value` 0–1, or null while the total is unknown (indeterminate). */
export function ProgressBar({
  value,
  label,
  tone = 'accent',
  className
}: {
  value: number | null
  /** Accessible name (already translated). */
  label: string
  tone?: 'accent' | 'success' | 'warning' | 'danger'
  className?: string
}): React.JSX.Element {
  const percent = value === null ? null : Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      className={cx(
        'h-1.5 min-w-16 shrink-0 overflow-hidden rounded-full bg-surface-muted',
        className
      )}
    >
      <div
        className={cx(
          'h-full rounded-full',
          tone === 'accent' && 'bg-accent',
          tone === 'success' && 'bg-success',
          tone === 'warning' && 'bg-warning',
          tone === 'danger' && 'bg-danger',
          percent === null && 'w-1/3 animate-pulse'
        )}
        style={percent === null ? undefined : { width: `${percent}%` }}
      />
    </div>
  )
}
