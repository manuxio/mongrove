/**
 * Editable code with syntax highlighting.
 *
 * A `<textarea>` with transparent text (it keeps the caret, selection, undo, IME, spell and
 * screen-reader behaviour of a native field) laid exactly over a `<pre>` that shows the same
 * text highlighted. Both layers share font, size, padding, line height, tab size and
 * wrapping; the `<pre>` follows the textarea's scroll position.
 */
import {
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type Ref,
  type TextareaHTMLAttributes,
  type UIEvent
} from 'react'
import { Highlighted } from '@renderer/lib/highlight/Highlighted'
import type { CodeLanguage } from '@renderer/lib/highlight/languages'
import { cx } from './cx'

/** Text longer than this is highlighted a render later, so typing never waits for it. */
const DEFER_LENGTH = 50_000

const INDENT = '  '

/** Classes both layers must share so that every character sits at the same place. */
const LAYER =
  'm-0 border-0 px-2.5 py-1.5 font-mono text-code leading-relaxed [font-variant-ligatures:none] [tab-size:2] [scrollbar-gutter:stable]'

export interface CodeEditorProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'value' | 'onChange' | 'children' | 'wrap' | 'className'
> {
  value: string
  onChange: (value: string) => void
  language: CodeLanguage
  /** Marks the field invalid (sets aria-invalid; red border). */
  invalid?: boolean
  /** Wraps long lines instead of scrolling horizontally. */
  softWrap?: boolean
  /** Classes of the outer frame (size, flex). */
  className?: string
  ref?: Ref<HTMLTextAreaElement>
}

/** Inserts `text` at the selection, keeping the browser's undo history when possible. */
function insertAtSelection(
  textarea: HTMLTextAreaElement,
  text: string,
  onChange: (value: string) => void
): void {
  textarea.focus()
  // execCommand keeps Ctrl+Z working; it is deprecated but still the only way to do so.
  if (document.execCommand?.('insertText', false, text)) return
  const { selectionStart, selectionEnd, value } = textarea
  const next = value.slice(0, selectionStart) + text + value.slice(selectionEnd)
  onChange(next)
  const caret = selectionStart + text.length
  requestAnimationFrame(() => textarea.setSelectionRange(caret, caret))
}

export function CodeEditor({
  value,
  onChange,
  language,
  invalid,
  softWrap = false,
  className,
  ref,
  readOnly,
  disabled,
  onKeyDown,
  onScroll,
  ...props
}: CodeEditorProps): React.JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const deferred = useDeferredValue(value)
  const shown = value.length > DEFER_LENGTH ? deferred : value

  const setTextarea = useCallback(
    (element: HTMLTextAreaElement | null) => {
      textareaRef.current = element
      if (typeof ref === 'function') return ref(element)
      if (ref) ref.current = element
      return undefined
    },
    [ref]
  )

  const syncScroll = useCallback(() => {
    const textarea = textareaRef.current
    const pre = preRef.current
    if (!textarea || !pre) return
    pre.scrollTop = textarea.scrollTop
    pre.scrollLeft = textarea.scrollLeft
  }, [])

  useLayoutEffect(syncScroll, [shown, softWrap, syncScroll])

  const handleScroll = (event: UIEvent<HTMLTextAreaElement>): void => {
    syncScroll()
    onScroll?.(event)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    onKeyDown?.(event)
    if (event.defaultPrevented || readOnly || disabled) return
    // Tab indents; Shift+Tab still moves focus back, so the field is never a keyboard trap.
    if (
      event.key === 'Tab' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      insertAtSelection(event.currentTarget, INDENT, onChange)
    }
  }

  const wrapping = softWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'

  return (
    <div className={cx('mg-field relative flex h-auto flex-col overflow-hidden p-0', className)}>
      <pre
        ref={preRef}
        aria-hidden="true"
        className={cx(
          LAYER,
          wrapping,
          // Extra room at the end so the overlay can scroll as far as the textarea does.
          'pointer-events-none absolute inset-0 overflow-hidden pr-[calc(0.625rem+1rem)] pb-[calc(0.375rem+1rem)] text-fg'
        )}
      >
        <Highlighted code={shown} language={language} />
        {'\n'}
      </pre>
      <textarea
        ref={setTextarea}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onScroll={handleScroll}
        readOnly={readOnly}
        disabled={disabled}
        wrap={softWrap ? 'soft' : 'off'}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        aria-invalid={invalid ? true : undefined}
        {...props}
        className={cx(
          LAYER,
          wrapping,
          'relative block min-h-0 w-full flex-1 resize-none overflow-auto bg-transparent text-transparent caret-fg outline-none select-text placeholder:font-sans placeholder:text-fg-muted selection:bg-focus/30'
        )}
      />
    </div>
  )
}
