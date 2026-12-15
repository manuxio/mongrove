/**
 * Differences between a document as read and as edited (the editor's *Changes* tab, the
 * footer summary, the pending-change markers).
 *
 * STUB: signatures fixed by the integration; implementation pending.
 */
import type { DocumentPath } from './paths'
import type { EditableType } from './typed-values'

export type ChangeKind = 'added' | 'removed' | 'value' | 'type' | 'renamed'

export interface DocumentChange {
  kind: ChangeKind
  /** Path in the edited document (in the original for `removed`). */
  path: DocumentPath
  /** For `renamed`: the old key. */
  oldKey?: string
  before?: unknown
  after?: unknown
  /** For `type` (a type change, possibly with a value change too). */
  beforeType?: EditableType | null
  afterType?: EditableType | null
}

/**
 * Changes, outermost first, in document order. Renames are detected when a removed and an
 * added field at the same position have equal values. Equal means same BSON type and value
 * (Int32 5 and Double 5 differ).
 */
export function diffDocuments(original: unknown, edited: unknown): DocumentChange[] {
  void original
  void edited
  throw new Error('not implemented')
}

/** Same BSON type and value, deeply, with field order significant. */
export function sameValue(a: unknown, b: unknown): boolean {
  void a
  void b
  throw new Error('not implemented')
}
