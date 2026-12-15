import { useEffect, useRef } from 'react'
import { Popover } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { editableTypeOf } from '@shared/documents/typed-values'
import { InlineKeyEditor } from '../documents/InlineKeyEditor'
import { InlineValueEditor } from '../documents/InlineValueEditor'
import { CONTAIN_EVENTS, type EndHow } from '../documents/inline-edit'

interface TableCellEditorProps {
  mode: 'value' | 'key'
  field: string
  value: unknown
  /** Translated problem of a new key (empty, duplicate), or null when valid. */
  validateKey: (key: string) => string | null
  onConfirmValue: (value: unknown, how: EndHow) => void
  onConfirmRename: (key: string, how: EndHow) => void
  onCancel: (how: EndHow) => void
}

/**
 * Inline editor of a table cell: a popover anchored under the cell, wide enough for the
 * type menu and the value field whatever the column width. Render it inside the cell (a
 * `relative` box). Enter applies, Escape cancels, a click outside applies a valid change;
 * Tab, Shift+Tab, ↓ and ↑ apply it and move to another cell (see `EndHow`).
 */
export function TableCellEditor({
  mode,
  field,
  value,
  validateKey,
  onConfirmValue,
  onConfirmRename,
  onCancel
}: TableCellEditorProps): React.JSX.Element | null {
  const { t } = useTranslation('documents')
  const anchor = useRef<HTMLDivElement>(null)
  // Tab moves the editor to cells that may be scrolled out of view.
  useEffect(() => {
    anchor.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [])
  const type = mode === 'value' ? editableTypeOf(value) : null
  if (mode === 'value' && type === null) return null
  return (
    <Popover.Root open>
      <Popover.Anchor ref={anchor} className="pointer-events-none absolute inset-0 scroll-mt-10" />
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          aria-label={
            mode === 'value'
              ? t('inline.valueOf', { key: field })
              : t('inline.keyOf', { key: field })
          }
          // The editor focuses its field, ends on a click outside and restores the focus.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            onCancel('key')
          }}
          {...CONTAIN_EVENTS}
          className="z-50 w-[max(22.5rem,var(--radix-popper-anchor-width))] max-w-[calc(100vw-1rem)] rounded-panel border border-border bg-popover p-2 text-fg shadow-lg"
        >
          {type !== null ? (
            <InlineValueEditor
              value={value}
              type={type}
              fieldKey={field}
              onConfirm={onConfirmValue}
              onCancel={onCancel}
              className="min-w-0"
            />
          ) : (
            <InlineKeyEditor
              initial={field}
              validate={validateKey}
              onConfirm={onConfirmRename}
              onCancel={onCancel}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
