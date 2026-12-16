import { useTranslation } from 'react-i18next'
import {
  VALUE_TYPES,
  parseValue,
  valueOf,
  type BuilderValue,
  type ValueType
} from '@shared/bulk/builder'
import { convertValue, formatEditableValue } from '@shared/documents/typed-values'
import { formatShellValue } from '@shared/query/shell-format'
import { cx } from '@renderer/components/ui/cx'
import { fieldClass, Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { BSON_TYPE_NAMES } from '../results/bson-types'

/** Placeholder of the value field per type (data formats: not translated). */
const PLACEHOLDERS: Partial<Record<ValueType, string>> = {
  int32: '0',
  int64: '0',
  double: '0.0',
  decimal128: '0.00',
  date: '2026-12-16T09:00:00Z',
  objectId: '6b22e098bc6122ba495757f6'
}

/** The parsed value of a typed value, or undefined when its text is not valid. */
function tryParse(value: BuilderValue): { value: unknown } | undefined {
  try {
    return { value: parseValue(value, 'value') }
  } catch {
    return undefined
  }
}

/**
 * Changes the type of a value, converting its text when possible (`"42"` String → Int32 42,
 * any valid value → its shell syntax); otherwise the text stays and is checked for the new
 * type.
 */
export function changeValueType(value: BuilderValue, type: ValueType): BuilderValue {
  if (type === value.type) return value
  if (type === 'null') return { type, text: '' }
  const fallback = (): BuilderValue => ({
    type,
    text: type === 'boolean' ? 'false' : value.type === 'null' ? '' : value.text
  })
  const parsed = tryParse(value)
  if (!parsed) return fallback()
  if (type === 'shell') return { type, text: formatShellValue(parsed.value) }
  if (value.type === 'shell') {
    const typed = valueOf(parsed.value)
    if (typed.type === type) return typed
    const converted = convertValue(parsed.value, type)
    return converted.ok ? { type, text: formatEditableValue(converted.value, type) } : fallback()
  }
  const converted = convertValue(parsed.value, type)
  return converted.ok ? { type, text: formatEditableValue(converted.value, type) } : fallback()
}

export interface ValueInputProps {
  value: BuilderValue
  onChange: (value: BuilderValue) => void
  /** Types offered (default: all). */
  types?: readonly ValueType[]
  /** Accessible name of the value field (already translated). */
  ariaLabel: string
  invalid?: boolean
  describedBy?: string
  className?: string
}

/**
 * A typed value (features/bulk-changes.md, "Set to a value"): the BSON type, then the value
 * as text, parsed with the document editor's rules (`documents/typed-values`); *Shell /
 * EJSON* takes any value in shell syntax (documents, arrays, `ISODate(…)`).
 */
export function ValueInput({
  value,
  onChange,
  types = VALUE_TYPES,
  ariaLabel,
  invalid,
  describedBy,
  className
}: ValueInputProps): React.JSX.Element {
  const { t } = useTranslation('bulk')
  const typeLabel = (type: ValueType): string =>
    type === 'shell' ? t('value.shell') : BSON_TYPE_NAMES[type]
  return (
    <div className={cx('flex min-w-0 items-center gap-2', className)}>
      <NativeSelect<ValueType>
        ariaLabel={t('value.typeOf', { name: ariaLabel })}
        value={value.type}
        onChange={(type) => onChange(changeValueType(value, type))}
        options={types.map((type) => ({ value: type, label: typeLabel(type) }))}
        className="w-32 shrink-0"
      />
      {value.type === 'boolean' ? (
        <label
          className={fieldClass({
            mono: true,
            className: 'flex min-w-0 flex-1 items-center gap-2'
          })}
        >
          <input
            type="checkbox"
            checked={value.text.trim() === 'true'}
            aria-label={ariaLabel}
            aria-describedby={describedBy}
            onChange={(event) => onChange({ type: 'boolean', text: String(event.target.checked) })}
            className="size-4 shrink-0 accent-accent"
          />
          <span>{String(value.text.trim() === 'true')}</span>
        </label>
      ) : value.type === 'null' ? (
        <span
          aria-label={ariaLabel}
          className={fieldClass({
            mono: true,
            className: 'flex min-w-0 flex-1 items-center text-fg-muted italic'
          })}
        >
          {String(null)}
        </span>
      ) : (
        <Input
          mono
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          invalid={invalid}
          value={value.text}
          placeholder={
            value.type === 'shell' ? t('value.shellPlaceholder') : PLACEHOLDERS[value.type]
          }
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onChange({ type: value.type, text: event.target.value })}
          className="min-w-0 flex-1"
        />
      )}
    </div>
  )
}
