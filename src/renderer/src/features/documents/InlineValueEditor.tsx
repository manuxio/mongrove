import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditableType } from '@shared/documents/typed-values'
import { TypedValueInput } from './editor/TypedValueInput'

interface InlineValueEditorProps {
  value: unknown
  type: EditableType
  /** Field name or index, for the accessible name. */
  fieldKey: string
  onConfirm: (value: unknown) => void
  onCancel: () => void
}

/**
 * A value edited in place in the tree or table view: type menu + value field. Enter
 * confirms (only a valid value), Escape cancels.
 */
export function InlineValueEditor({
  value,
  type,
  fieldKey,
  onConfirm,
  onCancel
}: InlineValueEditorProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  // Last valid value and type; `invalid` while the text does not parse.
  const [draft, setDraft] = useState<{ value: unknown; type: EditableType }>({ value, type })
  const [invalid, setInvalid] = useState(false)

  return (
    <div
      data-inline-editor=""
      className="min-w-0 flex-1"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      // Keys (also from the type menu's portal) belong to the editor, not to the view.
      onKeyDown={(event) => event.stopPropagation()}
    >
      <TypedValueInput
        value={draft.value}
        type={draft.type}
        compact
        autoFocus
        ariaLabel={t('inline.valueOf', { key: fieldKey })}
        onChange={(next) => {
          setInvalid('error' in next)
          if (!('error' in next)) setDraft(next)
        }}
        onConfirm={() => {
          if (!invalid) onConfirm(draft.value)
        }}
        onCancel={onCancel}
      />
    </div>
  )
}
