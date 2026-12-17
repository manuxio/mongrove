import type { SVGProps } from 'react'
import type { ChartType } from './settings'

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

const PATHS: Record<ChartType, React.JSX.Element> = {
  timeseries: <path d="M3 17l5-6 4 3 5-7 4 4M3 21h18" />,
  histogram: <path d="M4 20V12h4v8M10 20V6h4v14M16 20v-9h4v9M3 21h18" />,
  bars: <path d="M4 6h10M4 11h16M4 16h7M3 3v18" />,
  scatter: (
    <>
      <circle cx="7" cy="15" r="1.5" />
      <circle cx="11" cy="9" r="1.5" />
      <circle cx="15" cy="13" r="1.5" />
      <circle cx="18" cy="6" r="1.5" />
      <path d="M3 3v18h18" />
    </>
  ),
  heatmap: (
    <path d="M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z" />
  ),
  single: <path d="M6 18V6l-2 2M10 6h5a2 2 0 0 1 0 4h-3a2 2 0 0 0-2 2v6h7" />
}

export function ChartTypeIcon({
  type,
  ...props
}: IconProps & { type: ChartType }): React.JSX.Element {
  return <Svg {...props}>{PATHS[type]}</Svg>
}

export function SettingsPanelIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </Svg>
  )
}

export function TableIcon(props: IconProps): React.JSX.Element {
  return (
    <Svg {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M3 15h18M9 4v16" />
    </Svg>
  )
}
