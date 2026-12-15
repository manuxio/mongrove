import type { SVGProps } from 'react'

// Shared with the base components.
export {
  AlertIcon as WarningIcon,
  ChevronDownIcon,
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
