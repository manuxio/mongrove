import type { RowA11y } from './SettingRow'

export interface RowSelectOption<T extends string> {
  value: T
  /** Already translated. */
  label: string
  lang?: string
}

interface RowSelectProps<T extends string> extends RowA11y {
  value: T
  onChange: (value: T) => void
  options: readonly RowSelectOption<T>[]
}

/** Native select named by its settings row (keyboard and screen-reader friendly). */
export function RowSelect<T extends string>({
  value,
  onChange,
  options,
  labelId,
  hintId
}: RowSelectProps<T>): React.JSX.Element {
  return (
    <select
      aria-labelledby={labelId}
      aria-describedby={hintId}
      value={value}
      onChange={(event) => {
        const next = options.find((option) => option.value === event.target.value)
        if (next) onChange(next.value)
      }}
      className="h-9 w-full max-w-[16rem] min-w-0 rounded-md border border-border-strong bg-surface px-2 text-fg focus:border-focus focus:outline-none"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} lang={option.lang}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
