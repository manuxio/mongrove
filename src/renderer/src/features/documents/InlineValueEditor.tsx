import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditableType } from '@shared/documents/typed-values'
import { cx } from '@renderer/components/ui/cx'
import { TypedValueInput, type TypedValueInputProps } from './editor/TypedValueInput'
import { CONTAIN_EVENTS, useFocusOnOpen, useOutsidePointerDown, type EndHow } from './inline-edit'

interface InlineValueEditorProps {
  value: unknown
  type: EditableType
  /** Field name or index, for the accessible name. */
  fieldKey: string
  /** A changed, valid value was confirmed (Enter, a click outside, or a move). */
  onConfirm: (value: unknown, how: EndHow) => void
  /** Escape, a click outside with an invalid or unchanged value, or a move with an unchanged one. */
  onCancel: (how: EndHow) => void
  /** Where the type menu and the value field go (see `TypedValueInput`). */
  layout?: TypedValueInputProps['layout']
  className?: string
}

/**
 * A value edited in place in the tree or table view: type menu + value field. Enter
 * confirms (only a valid value), Escape cancels; a click outside the editor confirms a
 * valid change and drops an invalid one. Tab, Shift+Tab, ↓ and ↑ apply a valid value and
 * move to another edit (see `EndHow`); with an invalid value the editor stays.
 */
export function InlineValueEditor({
  value,
  type,
  fieldKey,
  onConfirm,
  onCancel,
  layout,
  className
}: InlineValueEditorProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const scope = useRef<HTMLDivElement>(null)
  // Last valid value and type; `invalid` while the text does not parse.
  const [draft, setDraft] = useState<{ value: unknown; type: EditableType }>({ value, type })
  const [invalid, setInvalid] = useState(false)
  const [changed, setChanged] = useState(false)

  const finish = (how: EndHow): void => {
    if (invalid || !changed) onCancel(how)
    else onConfirm(draft.value, how)
  }
  useOutsidePointerDown(scope, () => finish('outside'))
  useFocusOnOpen(scope)

  return (
    <div
      ref={scope}
      data-inline-editor=""
      className={cx('select-text', className ?? 'min-w-0 flex-1')}
      {...CONTAIN_EVENTS}
    >
      <TypedValueInput
        value={draft.value}
        type={draft.type}
        compact
        autoFocus
        ariaLabel={t('inline.valueOf', { key: fieldKey })}
        typeAriaLabel={t('inline.typeOf', { key: fieldKey })}
        layout={layout}
        onChange={(next) => {
          setInvalid('error' in next)
          if (!('error' in next)) {
            setDraft(next)
            setChanged(true)
          }
        }}
        onConfirm={() => {
          if (!invalid) finish('key')
        }}
        onCancel={() => onCancel('key')}
        onNavigate={(move) => {
          if (!invalid) finish(move)
        }}
      />
    </div>
  )
}
