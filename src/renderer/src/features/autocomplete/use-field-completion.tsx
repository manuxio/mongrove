/**
 * Field-name autocompletion for a shell-syntax textarea (features/field-autocompletion.md).
 * Reusable by any field that edits a document in shell syntax (query fields, aggregation
 * stages): give it the textarea, the text and the target collection, then wire the returned
 * handlers on the textarea and render `popup` and `warnings`.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react'
import {
  completionContext,
  completionItems,
  unknownFields,
  type CompletionContext,
  type CompletionFieldKind,
  type CompletionItem,
  type UnknownField
} from '@shared/query/completion'
import type { CollectionRef } from '@shared/types/explorer'
import { caretCoordinates, type CaretRect } from './caret-coordinates'
import { CompletionPopup, optionId } from './CompletionPopup'
import { useSchemaSample } from './schema-cache'
import { UnknownFieldWarnings } from './UnknownFieldWarnings'

/** Warnings wait for a pause in typing, so a half-typed name is not reported. */
const WARNING_DELAY_MS = 600

export interface FieldCompletionOptions {
  /** Collection whose sample feeds the suggestions; null/undefined disables the feature. */
  target: CollectionRef | null | undefined
  kind: CompletionFieldKind
  value: string
  onChange: (value: string) => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
}

export interface FieldCompletion {
  /**
   * Handlers for the textarea. `onKeyDown` calls `preventDefault()` on the keys it uses
   * (↑/↓, Enter, Tab, Esc while the list is open; Ctrl+Space): chain other handlers only
   * when `event.defaultPrevented` is false. Keys with Alt and Ctrl+Enter are never used.
   */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onInput: (event: FormEvent<HTMLTextAreaElement>) => void
  onSelect: () => void
  onFocus: (event: FocusEvent<HTMLTextAreaElement>) => void
  onBlur: (event: FocusEvent<HTMLTextAreaElement>) => void
  /** ARIA attributes for the textarea. */
  ariaProps: {
    'aria-autocomplete'?: 'list'
    'aria-controls'?: string
    'aria-activedescendant'?: string
  }
  /** The suggestion list (a portal), or null. */
  popup: ReactNode
  /** Unknown-field notes for under the field, or null. */
  warnings: ReactNode
  /** Id of the warnings element when shown (for `aria-describedby`). */
  warningsId: string | undefined
}

interface OpenState {
  context: CompletionContext
  anchor: CaretRect
  active: number
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/** Replaces `start..end` keeping the browser's undo history when possible. */
function replaceRange(
  textarea: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
  onChange: (value: string) => void
): void {
  textarea.focus()
  textarea.setSelectionRange(start, end)
  // execCommand keeps Ctrl+Z working; it is deprecated but still the only way to do so.
  if (document.execCommand?.('insertText', false, text)) return
  const value = textarea.value
  onChange(value.slice(0, start) + text + value.slice(end))
  const caret = start + text.length
  requestAnimationFrame(() => textarea.setSelectionRange(caret, caret))
}

export function useFieldCompletion({
  target,
  kind,
  value,
  onChange,
  textareaRef
}: FieldCompletionOptions): FieldCompletion {
  const enabled = !!target
  const listId = useId()
  const warningsId = `${listId}-warnings`
  const { entry, load } = useSchemaSample(target ?? null)
  const fields = useMemo(() => entry?.sample?.fields ?? [], [entry])
  const [open, setOpen] = useState<OpenState | null>(null)
  /** Set by a typing input event; read when the new value arrives. */
  const typed = useRef<'insert' | 'delete' | null>(null)
  /** Set while the hook itself edits the text, so that its own input is not "typing". */
  const applying = useRef(false)

  const items = useMemo<CompletionItem[]>(
    () => (open ? completionItems(fields, open.context) : []),
    [fields, open]
  )

  const close = useCallback(() => setOpen(null), [])

  /** Opens (or updates) the list for the caret position; closes it outside key positions. */
  const refreshAtCaret = useCallback(
    (force: boolean) => {
      const textarea = textareaRef.current
      if (!textarea || !enabled) return
      const caret = textarea.selectionStart
      if (textarea.selectionEnd !== caret) return setOpen(null)
      const context = completionContext(textarea.value, caret, kind)
      if (!context) return setOpen(null)
      setOpen((previous) => {
        if (!previous && !force) return null
        return {
          context,
          anchor: caretCoordinates(textarea, context.start),
          active: previous && previous.context.start === context.start ? previous.active : 0
        }
      })
    },
    [enabled, kind, textareaRef]
  )

  // Typing opens the list; deleting only updates it when it is already open.
  useEffect(() => {
    const kindOfEdit = typed.current
    typed.current = null
    if (!kindOfEdit) return
    refreshAtCaret(kindOfEdit === 'insert')
  }, [value, refreshAtCaret])

  // Nothing to show once the sample is loaded and no suggestion matches.
  const visible =
    open !== null && (items.length > 0 || entry === undefined || entry.status !== 'ready')
  const active = open ? Math.min(open.active, Math.max(items.length - 1, 0)) : 0

  const accept = useCallback(
    (index: number) => {
      const textarea = textareaRef.current
      const item = items[index]
      if (!textarea || !open || !item) return
      applying.current = true
      try {
        replaceRange(textarea, open.context.start, open.context.end, item.insertText, onChange)
      } finally {
        applying.current = false
      }
      setOpen(null)
    },
    [items, onChange, open, textareaRef]
  )

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!enabled) return
      const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      if (event.key === ' ' && event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault()
        load()
        refreshAtCaret(true)
        return
      }
      if (!visible) return
      if (event.altKey || event.ctrlKey || event.metaKey) {
        // Alt+↑/↓ (history), Ctrl+Enter (run)…: leave them to the field and close the list.
        close()
        return
      }
      const count = items.length
      if (event.key === 'ArrowDown' && count > 0) {
        event.preventDefault()
        setOpen((s) => (s ? { ...s, active: (active + 1) % count } : s))
      } else if (event.key === 'ArrowUp' && count > 0) {
        event.preventDefault()
        setOpen((s) => (s ? { ...s, active: (active - 1 + count) % count } : s))
      } else if ((event.key === 'Enter' || event.key === 'Tab') && plain && count > 0) {
        event.preventDefault()
        accept(active)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    },
    [accept, active, close, enabled, items.length, load, refreshAtCaret, visible]
  )

  const onInput = useCallback((event: FormEvent<HTMLTextAreaElement>) => {
    if (applying.current) return
    const inputType = (event.nativeEvent as InputEvent).inputType ?? ''
    if (inputType.startsWith('insert') && inputType !== 'insertFromPaste') typed.current = 'insert'
    else if (inputType.startsWith('delete')) typed.current = 'delete'
  }, [])

  const onSelect = useCallback(() => {
    if (open) refreshAtCaret(false)
  }, [open, refreshAtCaret])

  const onFocus = useCallback(() => {
    if (enabled) load()
  }, [enabled, load])

  const onBlur = useCallback(() => close(), [close])

  // Warnings for fields the sample does not have.
  const debouncedValue = useDebounced(value, WARNING_DELAY_MS)
  const sample = entry?.sample
  const unknown = useMemo<UnknownField[]>(
    () => (enabled ? unknownFields(debouncedValue, kind, sample) : []),
    [debouncedValue, enabled, kind, sample]
  )

  const applySuggestion = useCallback(
    (warning: UnknownField) => {
      const textarea = textareaRef.current
      if (!textarea) return
      // The text may have changed since the warning was computed: find the key again.
      const current = unknownFields(textarea.value, kind, sample).find(
        (w) => w.path === warning.path
      )
      if (!current?.replacement) return
      applying.current = true
      try {
        replaceRange(
          textarea,
          current.token.start,
          current.token.end,
          current.replacement,
          onChange
        )
      } finally {
        applying.current = false
      }
    },
    [kind, onChange, sample, textareaRef]
  )

  const popup =
    visible && open ? (
      <CompletionPopup
        listId={listId}
        items={items}
        active={active}
        entry={entry}
        anchor={open.anchor}
        onActivate={(index) => setOpen((s) => (s ? { ...s, active: index } : s))}
        onAccept={accept}
        onRefresh={() => load(true)}
      />
    ) : null

  const showWarnings = unknown.length > 0
  return {
    onKeyDown,
    onInput,
    onSelect,
    onFocus,
    onBlur,
    ariaProps: enabled
      ? {
          'aria-autocomplete': 'list',
          'aria-controls': visible && items.length > 0 ? listId : undefined,
          'aria-activedescendant':
            visible && items.length > 0 ? optionId(listId, active) : undefined
        }
      : {},
    popup,
    warnings: showWarnings ? (
      <UnknownFieldWarnings id={warningsId} warnings={unknown} onUseSuggestion={applySuggestion} />
    ) : null,
    warningsId: showWarnings ? warningsId : undefined
  }
}
