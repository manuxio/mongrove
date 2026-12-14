import type { SVGProps } from 'react'

/**
 * Icons used by the layout, tabs, explorer and environment features (same style as
 * components/ui/icons.tsx: decorative, 1em, stroked with currentColor).
 */
type IconProps = SVGProps<SVGSVGElement>

function Svg({ children, ...props }: IconProps): React.JSX.Element {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  )
}

export function PlusIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  )
}

export function CloseIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  )
}

export function ChevronDownIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  )
}

export function WarningIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </Svg>
  )
}

export function LockIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  )
}

export function UnlockIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.8-1.3" />
    </Svg>
  )
}

/** Tree expander: a square with + (collapsed) or − (expanded). Never arrows (§2). */
export function ExpanderIcon({
  expanded,
  ...props
}: IconProps & { expanded: boolean }): React.JSX.Element {
  return (
    <Svg strokeWidth={1.5} {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d={expanded ? 'M8 12h8' : 'M8 12h8M12 8v8'} />
    </Svg>
  )
}
