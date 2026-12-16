import { useRef } from 'react'
import type { CollectionRef } from '@shared/types/explorer'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { cx } from '@renderer/components/ui/cx'
import { useReferenceCompletion } from './use-reference-completion'

export interface ExpressionEditorProps {
  value: string
  onChange: (value: string) => void
  target: CollectionRef
  ariaLabel: string
  placeholder?: string
  invalid?: boolean
  describedBy?: string
  /** Lines shown at least and at most (the editor grows with the text, then scrolls). */
  minLines?: number
  maxLines?: number
  className?: string
}

/** Height of a code editor showing `lines` lines (line height and padding of CodeEditor). */
export function codeHeight(text: string, minLines: number, maxLines: number): string {
  const lines = Math.max(minLines, Math.min(maxLines, text.split('\n').length))
  return `calc(${lines} * 1.625 * var(--text-code) + 0.875rem)`
}

/** An aggregation expression in shell syntax, highlighted, with `$field` completion. */
export function ExpressionEditor({
  value,
  onChange,
  target,
  ariaLabel,
  placeholder,
  invalid,
  describedBy,
  minLines = 2,
  maxLines = 8,
  className
}: ExpressionEditorProps): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const completion = useReferenceCompletion(target, ref, onChange)
  return (
    <div
      className={cx('min-w-0', className)}
      style={{ height: codeHeight(value, minLines, maxLines) }}
    >
      <CodeEditor
        ref={ref}
        value={value}
        onChange={onChange}
        language="shell"
        softWrap
        invalid={invalid}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        placeholder={placeholder}
        onKeyDown={completion.onKeyDown}
        onInput={completion.onInput}
        onBlur={completion.onBlur}
        {...completion.ariaProps}
        className="h-full w-full"
      />
      {completion.popup}
    </div>
  )
}
