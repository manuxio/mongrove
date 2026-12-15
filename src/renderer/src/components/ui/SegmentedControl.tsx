import { RadioGroup } from 'radix-ui'
import { cx } from './cx'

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
  ariaLabel?: string
  /** Id of a visible label (Field's `labelId`), instead of `ariaLabel`. */
  labelledBy?: string
  disabled?: boolean
  /** md 32 px (forms, default), sm 28 px (dense toolbars). */
  size?: 'sm' | 'md'
}

/**
 * A row of mutually exclusive options (radio group semantics, arrow-key navigation). As tall
 * as the other controls, and only as wide as its options.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  labelledBy,
  disabled = false,
  size = 'md'
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next)
        if (option) onChange(option.value)
      }}
      aria-label={labelledBy ? undefined : ariaLabel}
      aria-labelledby={labelledBy}
      orientation="horizontal"
      disabled={disabled}
      className={cx(
        'inline-flex w-fit max-w-full shrink-0 items-stretch gap-0.5 self-start rounded-control border border-border-strong bg-surface-muted p-0.5',
        size === 'md' ? 'h-control' : 'h-control-sm text-ui-sm'
      )}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          className="min-w-0 truncate rounded-chip px-3 text-fg-muted enabled:hover:text-fg disabled:opacity-40 data-[state=checked]:bg-surface data-[state=checked]:font-medium data-[state=checked]:text-fg data-[state=checked]:shadow-sm"
        >
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
