import { RadioGroup } from 'radix-ui'

export interface SegmentedOption<T extends string> {
  value: T
  /** Already translated. */
  label: string
}

export interface SegmentedControlProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  /** Accessible name of the group (already translated). */
  ariaLabel: string
  disabled?: boolean
}

/** A row of mutually exclusive options (radio group semantics, arrow-key navigation). */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next)
        if (option) onChange(option.value)
      }}
      aria-label={ariaLabel}
      orientation="horizontal"
      disabled={disabled}
      className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md border border-border-strong bg-surface-muted p-0.5"
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          className="min-h-7 rounded px-3 py-0.5 text-fg-muted hover:text-fg disabled:opacity-50 data-[state=checked]:bg-surface data-[state=checked]:font-medium data-[state=checked]:text-fg data-[state=checked]:shadow-sm"
        >
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
