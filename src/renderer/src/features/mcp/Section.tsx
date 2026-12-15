import type { ReactNode } from 'react'
import { cx } from '@renderer/components/ui/cx'

/** A titled block of the MCP pages: title, optional description and actions, then content. */
export function Section({
  title,
  description,
  actions,
  children,
  className
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cx('flex flex-col gap-3', className)}>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-ui-lg font-semibold text-fg">{title}</h3>
          {description && <p className="text-fg-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}
