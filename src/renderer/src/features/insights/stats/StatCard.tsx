import type { ReactNode } from 'react'

/** One measurement: a label, a large value and optional detail lines. */
export function StatCard({
  title,
  value,
  children
}: {
  title: string
  value: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-0.5 rounded-panel border border-border bg-surface px-4 py-3"
    >
      <h3 className="text-ui-sm text-fg-muted">{title}</h3>
      <p className="text-[1.375rem] leading-7 font-semibold break-words text-fg tabular-nums">
        {value}
      </p>
      {children}
    </section>
  )
}

export function StatDetail({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="text-ui-sm break-words text-fg-muted">{children}</p>
}

/** A titled block of a statistics view. */
export function StatSection({
  title,
  actions,
  children
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-fg">{title}</h2>
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}
