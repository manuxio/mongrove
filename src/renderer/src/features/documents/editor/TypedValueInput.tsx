/**
 * Type menu + value field, as in a row of the editor's Fields tab. Used by the editor and
 * by inline editing in the tree and table views.
 *
 * STUB: props fixed by the integration; implementation pending.
 */
import type { EditableType } from '@shared/documents/typed-values'

export interface TypedValueInputProps {
  /** Current value (decoded BSON value). */
  value: unknown
  type: EditableType
  /**
   * Called on every valid change with the new value and type; `error` is set (an i18n key
   * of `documentEditor`, already translated by the component) while the text is invalid.
   */
  onChange: (next: { value: unknown; type: EditableType } | { error: string }) => void
  /** Inline mode: compact, Enter confirms, Escape cancels. */
  compact?: boolean
  onConfirm?: () => void
  onCancel?: () => void
  autoFocus?: boolean
  disabled?: boolean
  /** Accessible name, already translated (e.g. "Value of customerId"). */
  ariaLabel: string
}

export function TypedValueInput(props: TypedValueInputProps): React.JSX.Element | null {
  void props
  return null
}
