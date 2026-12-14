import { useId } from 'react'
import { Switch as RadixSwitch } from 'radix-ui'

export interface SwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Already translated. */
  label: string
  description?: string
  disabled?: boolean
}

/** On/off switch with a clickable label and an optional description. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false
}: SwitchProps): React.JSX.Element {
  const id = useId()
  const descriptionId = `${id}-description`
  return (
    <div className="flex items-start gap-3">
      <RadixSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-describedby={description ? descriptionId : undefined}
        className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong bg-surface-muted transition-colors disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent"
      >
        <RadixSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-fg-muted transition-transform data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-accent-fg" />
      </RadixSwitch.Root>
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className="break-words text-fg">
          {label}
        </label>
        {description && (
          <p id={descriptionId} className="text-ui-sm break-words text-fg-muted">
            {description}
          </p>
        )}
      </div>
    </div>
  )
}
