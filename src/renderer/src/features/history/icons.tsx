import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

const CURRENT_COLOR = 'currentColor'
const NO_FILL = 'none'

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

/** Clock with a back arrow: the query history. */
export function HistoryIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </Svg>
  )
}

/** Star: saved queries (filled when the entry is saved). */
export function StarIcon({
  filled = false,
  ...props
}: IconProps & { filled?: boolean }): React.JSX.Element {
  return (
    <Svg {...props} fill={filled ? CURRENT_COLOR : NO_FILL}>
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z" />
    </Svg>
  )
}

/** Three dots: more actions. */
export function MoreIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </Svg>
  )
}

/** Folder with an arrow: load a saved query. */
export function LoadIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <path d="M12 11v5M9.5 13.5 12 16l2.5-2.5" />
    </Svg>
  )
}

/** Floppy disk: save the query. */
export function SaveIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M7 3v5h8V3M7 21v-7h10v7" />
    </Svg>
  )
}
