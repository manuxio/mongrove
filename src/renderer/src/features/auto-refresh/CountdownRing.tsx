const RADIUS = 9
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** A small ring that empties as the next auto-refresh comes closer. Decorative. */
export function CountdownRing({
  fraction,
  className
}: {
  /** Part of the countdown still to go, 0 to 1. */
  fraction: number
  className?: string
}): React.JSX.Element {
  const left = Math.min(1, Math.max(0, fraction))
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle
        cx="12"
        cy="12"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        opacity={0.25}
      />
      <circle
        cx="12"
        cy="12"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - left)}
        transform="rotate(-90 12 12)"
        className="transition-[stroke-dashoffset] duration-200 ease-linear"
      />
    </svg>
  )
}

/** Two bars: auto-refresh is paused. Decorative. */
export function PauseIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" />
      <rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" />
    </svg>
  )
}
