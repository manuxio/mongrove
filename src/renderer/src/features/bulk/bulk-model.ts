/**
 * When the bulk change may be confirmed (features/bulk-changes.md, "Running and the
 * result"). Kept free of React so it is unit-tested.
 */

export interface ConfirmInput {
  readOnly: boolean
  /** Something runs (backup, change) or the change already ran. */
  busy: boolean
  /** Filter, change and options are valid. */
  valid: boolean
  /** Key of the finished preview, or null when none finished. */
  previewKey: string | null
  /** Key of the current inputs (null while they are not valid). */
  currentKey: string | null
  /** Documents matched by that preview. */
  matched: number
  /** Collection name to type, when the connection asks for typed confirmation. */
  typedName: string | null
  typed: string
}

/**
 * Why the change cannot be confirmed yet, or null when it can. The order is the order in
 * which the user meets the conditions.
 */
export type ConfirmBlocker =
  'locked' | 'busy' | 'invalid' | 'preview' | 'stale' | 'noMatch' | 'typed'

export function confirmBlocker(input: ConfirmInput): ConfirmBlocker | null {
  if (input.readOnly) return 'locked'
  if (input.busy) return 'busy'
  if (!input.valid || input.currentKey === null) return 'invalid'
  if (input.previewKey === null) return 'preview'
  if (input.previewKey !== input.currentKey) return 'stale'
  if (input.matched === 0) return 'noMatch'
  if (input.typedName !== null && input.typed !== input.typedName) return 'typed'
  return null
}
