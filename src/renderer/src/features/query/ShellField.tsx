import { useCallback, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ShellParseResult } from '@shared/types/query'

const MAX_HEIGHT_PX = 240

interface ShellFieldProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  /** Debounced parse result of the field. */
  validation: ShellParseResult
  placeholder?: string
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
  placeholder
}: ShellFieldProps): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const errorText = useParseErrorText()(validation)
  const errorId = `${id}-error`

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight + 2, MAX_HEIGHT_PX)}px`
  }, [value])

  return (
    <>
      <label htmlFor={id} className="pt-2 break-words text-fg-muted">
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <textarea
          ref={ref}
          id={id}
          rows={1}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
          className={`block min-h-9 w-full min-w-0 resize-none overflow-y-auto rounded-md border bg-surface px-2.5 py-[7px] font-mono text-fg placeholder:text-fg-muted focus:border-focus focus:outline-none ${
            errorText ? 'border-danger' : 'border-border-strong'
          }`}
        />
        {errorText && (
          <p id={errorId} role="alert" className="text-ui-sm break-words text-danger">
            {errorText}
          </p>
        )}
      </div>
    </>
  )
}
