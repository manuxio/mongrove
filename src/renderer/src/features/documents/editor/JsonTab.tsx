/**
 * The *JSON* tab of the document editor: the whole document in shell syntax, editable, with
 * its first error and position under the text.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldError } from '@renderer/components/ui/Field'
import { Textarea } from '@renderer/components/ui/Input'

export interface JsonTabProps {
  text: string
  onChange: (text: string) => void
  /** Translated error (with its position), or null. */
  error: string | null
  readOnly: boolean
  autoFocus?: boolean
}

export function JsonTab({
  text,
  onChange,
  error,
  readOnly,
  autoFocus
}: JsonTabProps): React.JSX.Element {
  const { t } = useTranslation('documentEditor')
  const errorId = useId()
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-5 py-4">
      <Textarea
        mono
        value={text}
        onChange={(event) => onChange(event.target.value)}
        readOnly={readOnly}
        autoFocus={autoFocus}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={t('json.label')}
        invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        className="min-h-0 flex-1 resize-none overflow-auto leading-relaxed whitespace-pre select-text"
      />
      {error && (
        <FieldError id={errorId} live>
          {error}
        </FieldError>
      )}
    </div>
  )
}
