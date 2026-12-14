import { useId, type ReactNode } from 'react'

export interface RowA11y {
  /** Id of the visible label, for `aria-labelledby`. */
  labelId: string
  /** Id of the hint, for `aria-describedby` (undefined without a hint). */
  hintId: string | undefined
}

interface SettingRowProps {
  /** Already translated. */
  label: string
  /** Already translated; shown under the label in a muted colour. */
  hint?: string
  /** Aligns label and control at the top (for tall controls) instead of centring them. */
  alignTop?: boolean
  children: (a11y: RowA11y) => ReactNode
}

/** One setting: label and hint on the left, control on the right (wraps on narrow widths). */
export function SettingRow({
  label,
  hint,
  alignTop = false,
  children
}: SettingRowProps): React.JSX.Element {
  const id = useId()
  const labelId = `${id}-label`
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div
      className={`grid grid-cols-1 gap-x-6 gap-y-2 py-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] ${alignTop ? 'items-start' : 'items-center'}`}
    >
      <div className={`flex min-w-0 flex-col ${alignTop ? 'sm:pt-1.5' : ''}`}>
        <span id={labelId} className="break-words text-fg">
          {label}
        </span>
        {hint && (
          <span id={hintId} className="text-ui-sm break-words text-fg-muted">
            {hint}
          </span>
        )}
      </div>
      <div className="min-w-0">{children({ labelId, hintId })}</div>
    </div>
  )
}

interface SectionProps {
  /** Already translated. */
  title: string
  children: ReactNode
}

/** A titled group of settings rows. */
export function SettingsSection({ title, children }: SectionProps): React.JSX.Element {
  return (
    <section className="flex flex-col">
      <h3 className="mb-1 font-semibold">{title}</h3>
      {children}
    </section>
  )
}
