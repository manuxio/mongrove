import { NativeSelect, type SelectOption } from '@renderer/components/ui/Select'
import type { RowA11y } from './SettingRow'

export type RowSelectOption<T extends string> = SelectOption<T>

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
    <NativeSelect
      ariaLabelledBy={labelId}
      ariaDescribedBy={hintId}
      value={value}
      onChange={onChange}
      options={options}
      className="w-full max-w-[16rem]"
    />
  )
}
