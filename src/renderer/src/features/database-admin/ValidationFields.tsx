import { useTranslation } from 'react-i18next'
import { toIpc } from '@shared/bson-serialize'
import { textToDocument } from '@shared/documents/json-text'
import {
  VALIDATION_ACTIONS,
  VALIDATION_LEVELS,
  type ValidationAction,
  type ValidationLevel,
  type ValidationRules
} from '@shared/types/database-admin'
import { CodeEditor } from '../../components/ui/CodeEditor'
import { Field, FieldError } from '../../components/ui/Field'
import { Select } from '../../components/ui/Select'
import { useParseErrorText } from './errors'

export interface ValidationDraft {
  text: string
  level: ValidationLevel
  action: ValidationAction
}

export const EMPTY_VALIDATION: ValidationDraft = {
  text: '{\n  \n}',
  level: 'strict',
  action: 'error'
}

export type ParsedRules = { ok: true; rules: ValidationRules } | { ok: false; error: string }

/**
 * Parses the draft with the safe shell parser (never evaluated). Plain numbers keep the
 * type they had in `previous` (the current validator), as in the document editor.
 */
export function useParseValidation(): (draft: ValidationDraft, previous?: unknown) => ParsedRules {
  const errorText = useParseErrorText()
  return (draft, previous) => {
    const parsed = textToDocument(draft.text, previous)
    if (!parsed.ok) return { ok: false, error: errorText(parsed.code, parsed.position) }
    return {
      ok: true,
      rules: {
        validator: toIpc(parsed.document),
        validationLevel: draft.level,
        validationAction: draft.action
      }
    }
  }
}

/** Validator (shell syntax), validation level and action. */
export function ValidationFields({
  draft,
  onChange,
  error,
  readOnly = false
}: {
  draft: ValidationDraft
  onChange: (draft: ValidationDraft) => void
  error: string | null
  readOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation('databaseAdmin')
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('validation.validator')} hint={t('validation.validatorHint')}>
        {(ids) => (
          <>
            <CodeEditor
              id={ids.id}
              language="shell"
              value={draft.text}
              onChange={(text) => onChange({ ...draft, text })}
              readOnly={readOnly}
              invalid={error !== null}
              aria-describedby={ids.describedBy}
              spellCheck={false}
              className="h-48"
            />
            {error && <FieldError live>{error}</FieldError>}
          </>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Select
          label={t('validation.level')}
          value={draft.level}
          disabled={readOnly}
          onChange={(level) => onChange({ ...draft, level })}
          options={VALIDATION_LEVELS.map((value) => ({
            value,
            label: t(`validation.levels.${value}`)
          }))}
        />
        <Select
          label={t('validation.action')}
          value={draft.action}
          disabled={readOnly}
          onChange={(action) => onChange({ ...draft, action })}
          options={VALIDATION_ACTIONS.map((value) => ({
            value,
            label: t(`validation.actions.${value}`)
          }))}
        />
      </div>
    </div>
  )
}
