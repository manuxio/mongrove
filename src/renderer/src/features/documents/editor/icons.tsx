import type { SVGProps } from 'react'

/** Decorative plus sign (Add field), sized by font, stroked with currentColor. */
export function PlusIcon(props: SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}
