import type { SVGProps } from 'react'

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

/** Update many: stacked rows with a pencil. */
export function BulkUpdateIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M4 6h10M4 11h7M4 16h5" />
      <path d="M17.5 9.5l3 3-6.5 6.5H11v-3z" />
    </Svg>
  )
}

/** Delete many: stacked rows with a cross. */
export function BulkDeleteIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M4 6h12M4 11h8M4 16h5" />
      <path d="M15 14l5 5M20 14l-5 5" />
    </Svg>
  )
}

export function ArrowUpIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Svg>
  )
}

export function ArrowDownIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 5v14M6 13l6 6 6-6" />
    </Svg>
  )
}

export function PlusIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  )
}

export function CodeIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
    </Svg>
  )
}

export function TerminalIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M5 7l5 5-5 5M12 18h7" />
    </Svg>
  )
}

export function FileIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </Svg>
  )
}
