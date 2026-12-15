import type { SVGProps } from 'react'

// Shared with the base components.
export {
  AlertIcon,
  ChevronDownIcon,
  CloseIcon,
  LockIcon,
  SearchIcon,
  SpinnerIcon,
  UnlockIcon
} from '../../components/ui/icons'

type IconProps = SVGProps<SVGSVGElement>

/** Decorative icon: sized by font, stroked with currentColor. */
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

export function PlayIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
    </Svg>
  )
}

export function StopIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" />
    </Svg>
  )
}

export function RefreshIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </Svg>
  )
}

export function FirstPageIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M6 5v14" />
      <path d="m17 6-6 6 6 6" />
    </Svg>
  )
}

export function PreviousPageIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="m15 6-6 6 6 6" />
    </Svg>
  )
}

export function NextPageIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  )
}

export function LastPageIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M18 5v14" />
      <path d="m7 6 6 6-6 6" />
    </Svg>
  )
}

export function CopyIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </Svg>
  )
}

/** Square "+" / "−" box used to expand and collapse tree nodes (never arrows). */
export function ExpandBoxIcon({
  expanded,
  ...props
}: IconProps & { expanded: boolean }): React.JSX.Element {
  return (
    <Svg strokeWidth={1.5} {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8.5 12h7" />
      {!expanded && <path d="M12 8.5v7" />}
    </Svg>
  )
}

export function AddDocumentIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M12 11v6" />
      <path d="M9 14h6" />
    </Svg>
  )
}

export function EditIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13.5 6.5 4 4" />
    </Svg>
  )
}

export function ViewIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  )
}

export function TrashIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M4 7h16" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M9 7V4h6v3" />
    </Svg>
  )
}
