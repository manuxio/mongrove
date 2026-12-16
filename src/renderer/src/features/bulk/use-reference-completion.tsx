/**
 * `$field` completion in an aggregation expression (features/bulk-changes.md, "Free
 * expression"): typing `"$` (or `'$`) in a string lists the collection's sampled field paths;
 * accepting one replaces what was typed after the `$`. Same keys and popup as the field-name
 * autocompletion of the query fields (features/field-autocompletion.md).
 */
import {
  useCallback,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react'
import type { CompletionItem } from '@shared/query/completion'
import type { CollectionRef } from '@shared/types/explorer'
import { caretCoordinates, type CaretRect } from '../autocomplete/caret-coordinates'
import { CompletionPopup, optionId } from '../autocomplete/CompletionPopup'
import { useSchemaSample } from '../autocomplete/schema-cache'
import { matchFields } from './FieldPicker'

/** `"$partial` right before the caret: start of `partial` and the text typed. */
export function referenceContext(
  text: string,
  caret: number
): { start: number; typed: string } | null {
  const match = /["']\$([\p{L}\p{N}_.]*)$/u.exec(text.slice(0, caret))
  if (!match) return null
  const typed = match[1] ?? ''
  return { start: caret - typed.length, typed }
}

interface OpenState {
  start: number
  typed: string
  anchor: CaretRect
  active: number
}

export interface ReferenceCompletion {
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onInput: () => void
  onBlur: () => void
  ariaProps: {
    'aria-autocomplete': 'list'
    'aria-controls'?: string
    'aria-activedescendant'?: string
  }
  popup: ReactNode
}

export function useReferenceCompletion(
  target: CollectionRef,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  onChange: (value: string) => void
): ReferenceCompletion {
  const listId = useId()
  const { entry, load } = useSchemaSample(target)
  const [open, setOpen] = useState<OpenState | null>(null)
  const items = useMemo<CompletionItem[]>(
    () =>
      open
        ? matchFields(entry?.sample?.fields ?? [], open.typed).map((field) => ({
            kind: 'field',
            label: field.path,
            insertText: field.path,
            types: field.types.map((type) => type.type),
            count: field.count
          }))
        : [],
    [entry, open]
  )

  const refresh = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea || textarea.selectionStart !== textarea.selectionEnd) return setOpen(null)
    const context = referenceContext(textarea.value, textarea.selectionStart)
    if (!context) return setOpen(null)
    load()
    setOpen((previous) => ({
      ...context,
      anchor: caretCoordinates(textarea, context.start),
      active: previous && previous.start === context.start ? previous.active : 0
    }))
  }, [load, textareaRef])

  const accept = (index: number): void => {
    const textarea = textareaRef.current
    const item = items[index]
    if (!textarea || !open || !item) return
    const end = open.start + open.typed.length
    textarea.focus()
    textarea.setSelectionRange(open.start, end)
    // execCommand keeps Ctrl+Z working; it is deprecated but still the only way to do so.
    if (!document.execCommand?.('insertText', false, item.insertText)) {
      const value = textarea.value
      onChange(value.slice(0, open.start) + item.insertText + value.slice(end))
    }
    setOpen(null)
  }

  const visible = open !== null && items.length > 0
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!visible || !open) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setOpen({ ...open, active: (open.active + step + items.length) % items.length })
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      accept(open.active)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(null)
    }
  }

  return {
    onKeyDown,
    // After the browser applied the input (the caret is at its new place).
    onInput: () => window.requestAnimationFrame(refresh),
    onBlur: () => setOpen(null),
    ariaProps: {
      'aria-autocomplete': 'list',
      ...(visible && open
        ? { 'aria-controls': listId, 'aria-activedescendant': optionId(listId, open.active) }
        : {})
    },
    popup:
      visible && open ? (
        <CompletionPopup
          listId={listId}
          items={items}
          active={open.active}
          entry={entry}
          anchor={open.anchor}
          onActivate={(index) => setOpen({ ...open, active: index })}
          onAccept={accept}
          onRefresh={() => load(true)}
        />
      ) : null
  }
}
