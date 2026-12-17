import { InfoIcon } from '@renderer/components/ui/icons'

/** A short explanation under the fields of a mechanism. */
export function AuthNote({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="flex items-start gap-2 rounded-md border border-border bg-surface-muted px-3 py-2.5 break-words text-fg-muted">
      <InfoIcon className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}
