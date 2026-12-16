import { useTranslation } from 'react-i18next'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { Field } from '@renderer/components/ui/Field'
import type { CustomDataResult } from './users-model'

/** Translates a custom data parse problem (with its position, like the query fields). */
export function useCustomDataError(): (result: CustomDataResult) => string | undefined {
  const { t, i18n } = useTranslation(['users', 'query'])
  return (result) => {
    if (result.ok) return undefined
    const message = i18n.exists(result.code) ? t(result.code) : t('query:fields.invalidSyntax')
    if (!result.position) return message
    return t('query:fields.errorWithPosition', {
      message,
      position: t('query:fields.position', {
        line: result.position.line,
        column: result.position.column
      })
    })
  }
}

/** Custom data of a user in shell syntax (parsed, never evaluated). */
export function CustomDataField({
  value,
  onChange,
  error,
  disabled = false
}: {
  value: string
  onChange: (value: string) => void
  /** Already translated. */
  error?: string
  disabled?: boolean
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <Field label={t('customData.label')} hint={t('customData.hint')} error={error}>
      {(ids) => (
        <CodeEditor
          id={ids.id}
          aria-describedby={ids.describedBy}
          language="shell"
          value={value}
          onChange={onChange}
          placeholder={t('customData.placeholder')}
          invalid={!!error}
          readOnly={disabled}
          softWrap
          className="h-24"
        />
      )}
    </Field>
  )
}
