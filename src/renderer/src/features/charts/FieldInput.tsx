import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { BSON_TYPE_NAMES } from '../results/bson-types'
import { suitableFields, type FieldInfo, type FieldKind, type FieldRole } from './field-discovery'

/** BSON type names are not translated (PROJECT.md §10); "number" and "other" are groups. */
const BSON_KINDS: Partial<Record<FieldKind, string>> = {
  date: BSON_TYPE_NAMES.date,
  objectId: BSON_TYPE_NAMES.objectId,
  string: BSON_TYPE_NAMES.string,
  boolean: BSON_TYPE_NAMES.boolean
}

interface FieldInputProps {
  label: string
  value: string
  onChange: (value: string) => void
  fields: readonly FieldInfo[]
  /** The kind of field offered; undefined = every field. */
  role?: FieldRole
  /** Shown when empty (what an empty value means: none, count…). */
  placeholder: string
  /** Documents read, for the "n of m documents" hint of each field. */
  total: number
}

/**
 * A field picker: the suitable fields of the documents read (with their types and how many
 * documents have them) in a list, and any path can be typed. Empty = none / count.
 */
export function FieldInput({
  label,
  value,
  onChange,
  fields,
  role,
  placeholder,
  total
}: FieldInputProps): React.JSX.Element {
  const { t, i18n } = useTranslation('charts')
  const listId = useId()
  // What is typed, until applied (null: the current value).
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? value
  const offered = role ? suitableFields(fields, role) : fields
  const number = new Intl.NumberFormat(i18n.language)
  const kindName = (kind: FieldKind): string =>
    BSON_KINDS[kind] ?? (kind === 'number' ? t('field.kindNumber') : t('field.kindOther'))
  const commit = (next: string): void => {
    const trimmed = next.trim()
    setDraft(null)
    if (trimmed !== value) onChange(trimmed)
  }
  return (
    <Field label={label}>
      {(ids) => (
        <>
          <Input
            id={ids.id}
            aria-describedby={ids.describedBy}
            mono
            value={text}
            placeholder={placeholder}
            list={listId}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              const next = event.target.value
              setDraft(next)
              // Picked from the list: apply at once.
              if (offered.some((field) => field.path === next)) commit(next)
            }}
            onBlur={() => commit(text)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit(text)
            }}
          />
          <datalist id={listId}>
            {offered.map((field) => (
              <option
                key={field.path}
                value={field.path}
                label={t('field.option', {
                  types: field.kinds.map(kindName).join(', '),
                  count: number.format(field.count),
                  total: number.format(total)
                })}
              />
            ))}
          </datalist>
        </>
      )}
    </Field>
  )
}
