import type { SVGProps } from 'react'

// Shared with the base components.
export {
  AlertIcon as WarningIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  LockIcon,
  UnlockIcon
} from '../components/ui/icons'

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

export function UserIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </Svg>
  )
}

export function ShieldIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6l-7-3Z" />
    </Svg>
  )
}

export function KeyIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.8 12.2 9.2-9.2M17 6l3 3M14 9l2 2" />
    </Svg>
  )
}

export function SignOutIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" />
    </Svg>
  )
}

export function NewWindowIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="3" y="5" width="14" height="14" rx="2" />
      <path d="M14 3h7v7M21 3l-8 8" />
    </Svg>
  )
}
