import { useId, type ReactNode } from 'react'

/**
 * A numbered step of the bulk change editor (features/bulk-changes.md, "Layout"): number,
 * title, an aside on the right (count badge, kind of update) and the body.
 */
export function Section({
  step,
  title,
  aside,
  children
}: {
  step: number
  title: string
  aside?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <header className="flex min-h-control-sm flex-wrap items-center gap-x-3 gap-y-1">
        <span
          aria-hidden="true"
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-subtle text-ui-sm font-semibold text-accent-text"
        >
          {step}
        </span>
        <h3 id={titleId} className="text-ui-lg font-semibold">
          {title}
        </h3>
        {aside && <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{aside}</div>}
      </header>
      <div className="flex flex-col gap-3 pl-9">{children}</div>
    </section>
  )
}
