import { useCallback, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ShellParseResult } from '@shared/types/query'
import { FieldError } from '@renderer/components/ui/Field'
import { Textarea } from '@renderer/components/ui/Input'
import type { CompletionFieldKind } from '@shared/query/completion'
import type { CollectionRef } from '@shared/types/explorer'
import { useFieldCompletion } from '../autocomplete/use-field-completion'

const MAX_HEIGHT_PX = 240

interface ShellFieldProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  /** Debounced parse result of the field. */
  validation: ShellParseResult
  placeholder?: string
  /** Field-name autocompletion (features/field-autocompletion.md); off when absent. */
  completion?: { target: CollectionRef; kind: CompletionFieldKind }
  /** Shown at the right of the field (recent-queries menu, features/query-history.md). */
  addon?: React.ReactNode
}

/** Translated message of a parse error, with its position when known. */
export function useParseErrorText(): (result: ShellParseResult) => string | null {
  const { t, i18n } = useTranslation('query')
  return useCallback(
    (result: ShellParseResult) => {
      if (result.ok) return null
      const { code, position } = result.error
      const message = i18n.exists(code, { ns: 'common' })
        ? t(code, { ns: 'common' })
        : t('fields.invalidSyntax')
      if (!position) return message
      return t('fields.errorWithPosition', {
        message,
        position: t('fields.position', { line: position.line, column: position.column })
      })
    },
    [t, i18n]
  )
}

/**
 * Single-line shell-syntax editor that grows to several lines as the text does (Enter adds a
 * line; Ctrl+Enter runs, handled by the tab). Monospaced, with live validation.
 */
export function ShellField({
  id,
  label,
  value,
  onChange,
  validation,
  placeholder,
  completion,
  addon
}: ShellFieldProps): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const errorText = useParseErrorText()(validation)
  const errorId = `${id}-error`
  const suggest = useFieldCompletion({
    target: completion?.target,
    kind: completion?.kind ?? 'filter',
    value,
    onChange,
    textareaRef: ref
  })
  const describedBy = [errorText ? errorId : null, suggest.warningsId].filter(Boolean).join(' ')

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight + 2, MAX_HEIGHT_PX)}px`
  }, [value])

  return (
    <>
      <label htmlFor={id} className="pt-1.5 break-words text-fg-muted">
        {label}
      </label>
      <div className="flex min-w-0 items-start gap-1">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Textarea
            ref={ref}
            id={id}
            rows={1}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            value={value}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            invalid={!!errorText}
            aria-describedby={describedBy || undefined}
            mono
            className="resize-none overflow-y-auto"
            onKeyDown={suggest.onKeyDown}
            onInput={suggest.onInput}
            onSelect={suggest.onSelect}
            onFocus={suggest.onFocus}
            onBlur={suggest.onBlur}
            {...suggest.ariaProps}
          />
          {suggest.popup}
          {errorText && (
            <FieldError id={errorId} live>
              {errorText}
            </FieldError>
          )}
          {suggest.warnings}
        </div>
        {addon}
      </div>
    </>
  )
}
